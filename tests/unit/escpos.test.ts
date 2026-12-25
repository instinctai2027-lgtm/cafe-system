import { describe, expect, it } from 'vitest';
import { encodeReceipt } from '@/server/printing/escpos';
import type { OrderView } from '@/server/services/order-view';

const order = {
  id: 'o1',
  tenantId: 't1',
  branchId: 'b1',
  orderNumber: 42,
  status: 'PAID',
  serviceType: 'TAKEAWAY',
  currency: 'EGP',
  subtotalMinor: 10000,
  discountMinor: 1000,
  taxMinor: 1400,
  serviceChargeMinor: 0,
  totalMinor: 10400,
  paidMinor: 10400,
  notes: null,
  createdAt: '2026-01-01T10:00:00.000Z',
  items: [
    {
      id: 'i1',
      productId: 'p1',
      productName: 'Turkish Coffee',
      productNameAr: 'قهوة تركي',
      sku: 'TC-01',
      quantity: 2,
      unitPriceMinor: 5500,
      modifiers: [],
      modifiersTotalMinor: 0,
      discountMinor: 1000,
      lineTotalMinor: 10000,
      notes: null,
      station: 'BAR',
      status: 'READY',
    },
  ],
} as unknown as OrderView;

function text(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('utf8');
}

describe('ESC/POS receipt encoder', () => {
  it('starts with the init sequence and ends with a cut', () => {
    const bytes = encodeReceipt(order, 'EGP', { header: 'DEMO CAFE' });
    expect(bytes[0]).toBe(0x1b);
    expect(bytes[1]).toBe(0x40);
    expect([...bytes.slice(-4)]).toEqual([0x1d, 0x56, 0x42, 0x00]);
  });

  it('prints the header, the order number and every money line', () => {
    const body = text(encodeReceipt(order, 'EGP', { header: 'DEMO CAFE', footer: 'Thank you' }));
    expect(body).toContain('DEMO CAFE');
    expect(body).toContain('#42');
    expect(body).toContain('2 x Turkish Coffee');
    expect(body).toContain('discount');
    expect(body).toContain('Subtotal');
    expect(body).toContain('TOTAL EGP');
    expect(body).toContain('104.00');
    expect(body).toContain('Thank you');
  });

  it('can skip the cut, for printers without a cutter', () => {
    const bytes = encodeReceipt(order, 'EGP', { cut: false });
    expect([...bytes.slice(-4)]).not.toEqual([0x1d, 0x56, 0x42, 0x00]);
  });

  it('keeps every line inside the configured width', () => {
    const body = text(encodeReceipt(order, 'EGP', { width: 32 }));
    const printable = body.split('\n').filter((entry) => !entry.startsWith('\x1b') && !entry.startsWith('\x1d'));
    for (const entry of printable) {
      expect(entry.replace(/\x1b\[[0-9;]*m/g, '').length).toBeLessThanOrEqual(32);
    }
  });
});
