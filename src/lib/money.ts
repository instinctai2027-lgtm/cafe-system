/**
 * Money handling.
 *
 * Every monetary value in the system is an integer count of minor units
 * (piastres for EGP, cents for USD). No floating point value ever touches a
 * price, a total or a payment: `numeric` columns are avoided for money and the
 * arithmetic below stays in integers, so totals are exact and reproducible.
 */

export type MinorUnits = number;

export const MINOR_UNITS_PER_MAJOR = 100;
export const BASIS_POINTS_PER_UNIT = 10_000;

export function assertMinorUnits(value: number, field = 'amount'): MinorUnits {
  if (!Number.isInteger(value)) {
    throw new TypeError(`${field} must be an integer number of minor units, received ${value}`);
  }
  if (!Number.isSafeInteger(value)) {
    throw new TypeError(`${field} is outside the safe integer range: ${value}`);
  }
  return value;
}

export function assertNonNegativeMinorUnits(value: number, field = 'amount'): MinorUnits {
  assertMinorUnits(value, field);
  if (value < 0) {
    throw new TypeError(`${field} must not be negative, received ${value}`);
  }
  return value;
}

export function sumMinor(values: readonly number[]): number {
  let total = 0;
  for (const value of values) {
    total += assertMinorUnits(value);
  }
  return assertMinorUnits(total, 'sum');
}

export function multiplyMinor(unitAmount: number, quantity: number): number {
  assertMinorUnits(unitAmount, 'unitAmount');
  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new TypeError(`quantity must be a positive integer, received ${quantity}`);
  }
  return assertMinorUnits(unitAmount * quantity, 'lineTotal');
}

/**
 * Percentage in basis points (100 bp = 1%). Rounded half up, in integer space.
 * `amount * bp` stays exact for any realistic bill: 1e9 minor units * 1e4 =
 * 1e13, far below Number.MAX_SAFE_INTEGER.
 */
export function applyBasisPoints(amount: number, basisPoints: number): number {
  assertNonNegativeMinorUnits(amount);
  if (!Number.isInteger(basisPoints) || basisPoints < 0) {
    throw new TypeError(`basisPoints must be a non-negative integer, received ${basisPoints}`);
  }
  const numerator = amount * basisPoints;
  const rounded = Math.floor((numerator + BASIS_POINTS_PER_UNIT / 2) / BASIS_POINTS_PER_UNIT);
  return assertMinorUnits(rounded, 'percentage');
}

export function formatMinor(amount: number, currency: string, locale = 'en-EG'): string {
  assertMinorUnits(amount);
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount / MINOR_UNITS_PER_MAJOR);
}

/**
 * Split an amount across weights without losing or inventing a minor unit.
 * Used for proportional discount allocation; the remainder is spread one unit
 * at a time over the largest fractional parts.
 */
export function allocateMinor(total: number, weights: readonly number[]): number[] {
  assertMinorUnits(total);
  if (weights.length === 0) return [];
  const weightSum = weights.reduce((acc, weight) => acc + weight, 0);
  if (weightSum <= 0) {
    throw new TypeError('allocateMinor requires a positive weight sum');
  }
  const raw = weights.map((weight) => (total * weight) / weightSum);
  const floored = raw.map((value) => Math.floor(value));
  let remainder = total - floored.reduce((acc, value) => acc + value, 0);
  const order = raw
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (const entry of order) {
    if (remainder <= 0) break;
    floored[entry.index] = (floored[entry.index] ?? 0) + 1;
    remainder -= 1;
  }
  return floored;
}
