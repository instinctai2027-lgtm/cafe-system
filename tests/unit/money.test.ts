import { describe, expect, it } from 'vitest';
import { allocateMinor, applyBasisPoints, assertMinorUnits, multiplyMinor, sumMinor } from '@/lib/money';

describe('money', () => {
  it('rejects non-integer amounts', () => {
    expect(() => assertMinorUnits(10.5)).toThrow();
    expect(assertMinorUnits(1050)).toBe(1050);
  });

  it('multiplies unit prices exactly', () => {
    expect(multiplyMinor(4500, 3)).toBe(13500);
    expect(() => multiplyMinor(4500, 0)).toThrow();
  });

  it('applies basis points with half-up rounding', () => {
    expect(applyBasisPoints(10_000, 500)).toBe(500);
    expect(applyBasisPoints(333, 500)).toBe(17); // 16.65 -> 17
    expect(applyBasisPoints(1000, 0)).toBe(0);
  });

  it('sums exactly and refuses a fractional amount', () => {
    expect(sumMinor([1, 2, 3])).toBe(6);
    expect(() => sumMinor([1, 2, 0.5])).toThrow(TypeError);
  });

  it('allocates a total without losing a minor unit', () => {
    const parts = allocateMinor(1000, [1, 1, 1]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(1000);
    expect(parts).toEqual([334, 333, 333]);
  });
});
