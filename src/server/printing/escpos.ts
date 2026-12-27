import type { OrderView } from '@/server/services/order-view';

/**
 * ESC/POS receipt bytes.
 *
 * This is deliberately a pure encoder: it turns an order into the byte stream a
 * thermal printer understands, and nothing here opens a socket, a USB device or a
 * background worker. A serverless app cannot own a printer connection, so the
 * transport is someone else's job - a small local print agent that fetches these
 * bytes and writes them to the device. Keeping the two apart is what lets the
 * browser-print path keep working for every cafe that has no print agent.
 *
 * Text is encoded as UTF-8. Arabic on ESC/POS depends on the printer's code page
 * and firmware; a printer that only knows single-byte code pages will need either
 * a transliteration step or the vendor's Arabic code page selected with FS &.
 * That limitation is real and is stated in the README rather than hidden.
 */

const ESC = 0x1b;
const GS = 0x1d;
const LF = 0x0a;

export interface EscPosOptions {
  /** Printed at the top; falls back to nothing. */
  readonly header?: string | null;
  readonly footer?: string | null;
  readonly width?: 32 | 42;
  readonly cut?: boolean;
}

function line(text: string): number[] {
  return [...Buffer.from(text, 'utf8'), LF];
}

function pad(left: string, right: string, width: number): string {
  const space = Math.max(1, width - left.length - right.length);
  return `${left}${' '.repeat(space)}${right}`;
}

export function encodeReceipt(order: OrderView, currency: string, options: EscPosOptions = {}): Uint8Array {
  const width = options.width ?? 42;
  const bytes: number[] = [];

  bytes.push(ESC, 0x40); // initialise
  if (options.header) {
    bytes.push(ESC, 0x61, 0x01); // centre
    bytes.push(ESC, 0x45, 0x01); // bold on
    bytes.push(...line(options.header));
    bytes.push(ESC, 0x45, 0x00); // bold off
  }
  bytes.push(ESC, 0x61, 0x00); // left
  bytes.push(...line(`#${order.orderNumber}  ${new Date(order.createdAt).toISOString().slice(0, 16).replace('T', ' ')}`));
  bytes.push(...line('-'.repeat(width)));

  for (const item of order.items) {
    const name = `${item.quantity} x ${item.productName}`;
    const amount = (item.lineTotalMinor / 100).toFixed(2);
    bytes.push(...line(pad(name.slice(0, width - amount.length - 1), amount, width)));
    if (item.discountMinor > 0) {
      const discount = `-${(item.discountMinor / 100).toFixed(2)}`;
      bytes.push(...line(pad('  discount', discount, width)));
    }
    if (item.notes) bytes.push(...line(`  ${item.notes}`));
  }

  bytes.push(...line('-'.repeat(width)));
  bytes.push(...line(pad('Subtotal', (order.subtotalMinor / 100).toFixed(2), width)));
  if (order.discountMinor > 0) {
    bytes.push(...line(pad('Discount', `-${(order.discountMinor / 100).toFixed(2)}`, width)));
  }
  if (order.serviceChargeMinor > 0) {
    bytes.push(...line(pad('Service', (order.serviceChargeMinor / 100).toFixed(2), width)));
  }
  if (order.taxMinor > 0) bytes.push(...line(pad('Tax', (order.taxMinor / 100).toFixed(2), width)));
  bytes.push(ESC, 0x45, 0x01);
  bytes.push(...line(pad(`TOTAL ${currency}`, (order.totalMinor / 100).toFixed(2), width)));
  bytes.push(ESC, 0x45, 0x00);
  bytes.push(...line(pad('Paid', (order.paidMinor / 100).toFixed(2), width)));

  if (options.footer) {
    bytes.push(ESC, 0x61, 0x01);
    bytes.push(...line(options.footer));
    bytes.push(ESC, 0x61, 0x00);
  }

  bytes.push(LF, LF, LF);
  if (options.cut !== false) bytes.push(GS, 0x56, 0x42, 0x00); // partial cut
  return Uint8Array.from(bytes);
}
