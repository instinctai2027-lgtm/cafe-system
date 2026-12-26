/** Display helpers shared by every screen. */
/**
 * An amount with its currency, the way the page reads it.
 *
 * The currency comes after the number: the interface is Arabic and right to left,
 * and "EGP 105.00" put the unit where the reader starts, which reads backwards in
 * every price on every screen.
 */
export function formatMoney(amountMinor: number, currency = 'EGP'): string {
  const amount = new Intl.NumberFormat('en-EG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amountMinor / 100);
  return `${amount} ${currency}`;
}

export function formatTime(iso: string | null): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

export function minutesSince(iso: string | null, now = Date.now()): number {
  if (!iso) return 0;
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
}

/**
 * Quantities are stored in thousandths of the unit, which is right for arithmetic
 * and wrong for reading. This prints what a person would say: 1650 ml is "1.65 L",
 * 720 g stays "720 g", 1200 g is "1.2 kg", and pieces stay pieces.
 */
export function formatQuantity(quantityMilli: number, unit: string, labels?: QuantityLabels): string {
  const l = labels ?? { gram: 'g', kilogram: 'kg', millilitre: 'ml', litre: 'L', piece: 'pcs' };
  const value = quantityMilli / 1000;
  const trimmed = (amount: number) => {
    const text = amount.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
    return text === '' ? '0' : text;
  };

  if (unit === 'GRAM') {
    return value >= 1000 ? `${trimmed(value / 1000)} ${l.kilogram}` : `${trimmed(value)} ${l.gram}`;
  }
  if (unit === 'MILLILITRE') {
    return value >= 1000 ? `${trimmed(value / 1000)} ${l.litre}` : `${trimmed(value)} ${l.millilitre}`;
  }
  return `${trimmed(value)} ${l.piece}`;
}

export interface QuantityLabels {
  readonly gram: string;
  readonly kilogram: string;
  readonly millilitre: string;
  readonly litre: string;
  readonly piece: string;
}

export function titleCase(value: string): string {
  return value
    .toLowerCase()
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}
