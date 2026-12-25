import { describe, expect, it } from 'vitest';
import { applyBasisPoints } from '@/lib/money';
import {
  priceOrder,
  type MenuProductContext,
  type ModifierContext,
  type ModifierGroupContext,
} from '@/server/services/pricing';

/**
 * The waiter's screen and the till have to agree on what a customer owes.
 *
 * The composer used to send the subtotal as its expected total while the server
 * priced subtotal + service charge + tax, so on any branch with a rate set every
 * order was refused as PRICE_CHANGED. These tests pin the two calculations to
 * each other, so that drift fails here instead of at the counter.
 */

const products = new Map<string, MenuProductContext>([
  ['p-flat', { productId: 'p-flat', name: 'Flat White', sku: 'FW-01', station: 'BAR', unitPriceMinor: 7000, isAvailable: true, groupIds: ['g-size'] }],
  ['p-water', { productId: 'p-water', name: 'Still Water', sku: 'SW-01', station: 'BAR', unitPriceMinor: 1500, isAvailable: true, groupIds: [] }],
]);

const groups = new Map<string, ModifierGroupContext>([
  ['g-size', { groupId: 'g-size', name: 'Size', isRequired: true, minSelect: 1, maxSelect: 1, isActive: true }],
]);

const modifiers = new Map<string, ModifierContext>([
  ['m-med', { modifierId: 'm-med', groupId: 'g-size', groupName: 'Size', name: 'Medium', priceDeltaMinor: 700, isActive: true }],
]);

/** Exactly what the composer does with its cart, in the same order of operations. */
function composerTotals(subtotalMinor: number, taxRateBp: number, serviceChargeBp: number) {
  const serviceChargeMinor = applyBasisPoints(subtotalMinor, serviceChargeBp);
  const taxMinor = applyBasisPoints(subtotalMinor, taxRateBp);
  return { subtotalMinor, serviceChargeMinor, taxMinor, totalMinor: subtotalMinor + serviceChargeMinor + taxMinor };
}

describe('the composer total matches the server total', () => {
  it('agrees with a service charge and a tax rate set', () => {
    const priced = priceOrder({
      lines: [
        { productId: 'p-flat', quantity: 2, modifierIds: ['m-med'] },
        { productId: 'p-water', quantity: 1, modifierIds: [] },
      ],
      products,
      groups,
      modifiers,
      taxRateBp: 1400,
      serviceChargeBp: 500,
    });
    // (7000 + 700) * 2 + 1500 = 16900
    const fromComposer = composerTotals(16900, 1400, 500);
    expect(fromComposer).toEqual({
      subtotalMinor: priced.subtotalMinor,
      serviceChargeMinor: priced.serviceChargeMinor,
      taxMinor: priced.taxMinor,
      totalMinor: priced.totalMinor,
    });
  });

  it('agrees when the branch charges nothing', () => {
    const priced = priceOrder({
      lines: [{ productId: 'p-water', quantity: 3, modifierIds: [] }],
      products,
      groups,
      modifiers,
      taxRateBp: 0,
      serviceChargeBp: 0,
    });
    expect(composerTotals(4500, 0, 0).totalMinor).toBe(priced.totalMinor);
    expect(priced.totalMinor).toBe(4500);
  });

  it('rounds a half piastre the same way as the server', () => {
    // 1500 minor at 5% is exactly 75; at 3.33% it lands on a fraction.
    const priced = priceOrder({
      lines: [{ productId: 'p-water', quantity: 1, modifierIds: [] }],
      products,
      groups,
      modifiers,
      taxRateBp: 333,
      serviceChargeBp: 0,
    });
    expect(composerTotals(1500, 333, 0).totalMinor).toBe(priced.totalMinor);
  });

  it('is not the subtotal once a rate is set', () => {
    // The exact shape of the bug this guards: subtotal alone must not be accepted.
    const priced = priceOrder({
      lines: [{ productId: 'p-water', quantity: 1, modifierIds: [] }],
      products,
      groups,
      modifiers,
      taxRateBp: 0,
      serviceChargeBp: 500,
    });
    expect(priced.totalMinor).toBe(1575);
    expect(composerTotals(1500, 0, 500).totalMinor).not.toBe(priced.subtotalMinor);
  });
});
