import { describe, expect, it } from 'vitest';
import { priceOrder, type MenuProductContext, type ModifierContext, type ModifierGroupContext } from '@/server/services/pricing';
import { AppError } from '@/server/errors';

const products = new Map<string, MenuProductContext>([
  ['p-flat', { productId: 'p-flat', name: 'Flat White', sku: 'FW-01', station: 'BAR', unitPriceMinor: 7000, isAvailable: true, groupIds: ['g-size', 'g-milk'] }],
  ['p-86', { productId: 'p-86', name: 'Sold out', sku: 'SO-01', station: 'BAR', unitPriceMinor: 5000, isAvailable: false, groupIds: [] }],
]);

const groups = new Map<string, ModifierGroupContext>([
  ['g-size', { groupId: 'g-size', name: 'Size', isRequired: true, minSelect: 1, maxSelect: 1, isActive: true }],
  ['g-milk', { groupId: 'g-milk', name: 'Milk', isRequired: false, minSelect: 0, maxSelect: 1, isActive: true }],
  ['g-extras', { groupId: 'g-extras', name: 'Extras', isRequired: false, minSelect: 0, maxSelect: 1, isActive: true }],
]);

const modifiers = new Map<string, ModifierContext>([
  ['m-med', { modifierId: 'm-med', groupId: 'g-size', groupName: 'Size', name: 'Medium', priceDeltaMinor: 700, isActive: true }],
  ['m-oat', { modifierId: 'm-oat', groupId: 'g-milk', groupName: 'Milk', name: 'Oat milk', priceDeltaMinor: 1000, isActive: true }],
  ['m-shot', { modifierId: 'm-shot', groupId: 'g-extras', groupName: 'Extras', name: 'Extra shot', priceDeltaMinor: 1500, isActive: true }],
  ['m-van', { modifierId: 'm-van', groupId: 'g-extras', groupName: 'Extras', name: 'Vanilla syrup', priceDeltaMinor: 1000, isActive: true }],
]);

describe('priceOrder', () => {
  it('prices lines on the server and multiplies modifiers per unit', () => {
    const result = priceOrder({
      lines: [{ productId: 'p-flat', quantity: 2, modifierIds: ['m-med', 'm-oat'] }],
      products,
      groups,
      modifiers,
      taxRateBp: 0,
      serviceChargeBp: 500,
    });
    // (7000 + 700 + 1000) * 2 = 17400
    expect(result.subtotalMinor).toBe(17400);
    expect(result.serviceChargeMinor).toBe(870);
    expect(result.totalMinor).toBe(18270);
    expect(result.lines[0]?.modifiers).toHaveLength(2);
  });

  it('charges the price this product gives the option, not the option default', () => {
    // Oat milk costs 10.00 on the menu; this item charges 12.50 for it.
    const prices = new Map([['p-flat:m-oat', 1250]]);
    const result = priceOrder({
      lines: [{ productId: 'p-flat', quantity: 1, modifierIds: ['m-med', 'm-oat'] }],
      products,
      groups,
      modifiers,
      modifierPrices: prices,
      taxRateBp: 0,
      serviceChargeBp: 0,
    });
    expect(result.lines[0]?.modifiers.find((m) => m.modifierId === 'm-oat')?.priceDeltaMinor).toBe(1250);
    // 7000 + 700 + 1250, and the snapshot on the line carries the price charged.
    expect(result.totalMinor).toBe(8950);
    expect(result.lines[0]?.modifiersTotalMinor).toBe(1950);
  });

  it('falls back to the option default when the product has no price of its own', () => {
    const result = priceOrder({
      lines: [{ productId: 'p-flat', quantity: 1, modifierIds: ['m-med', 'm-oat'] }],
      products,
      groups,
      modifiers,
      modifierPrices: new Map([['p-other:m-oat', 9999]]),
      taxRateBp: 0,
      serviceChargeBp: 0,
    });
    expect(result.lines[0]?.modifiers.find((m) => m.modifierId === 'm-oat')?.priceDeltaMinor).toBe(1000);
  });

  it('requires a choice in a required group', () => {
    try {
      priceOrder({ lines: [{ productId: 'p-flat', quantity: 1, modifierIds: [] }], products, groups, modifiers, taxRateBp: 0, serviceChargeBp: 0 });
      throw new Error('expected a modifier error');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe('MODIFIER_INVALID');
    }
  });

  it('rejects a modifier that does not belong to the product', () => {
    expect(() =>
      priceOrder({ lines: [{ productId: 'p-flat', quantity: 1, modifierIds: ['m-med', 'm-shot'] }], products, groups, modifiers, taxRateBp: 0, serviceChargeBp: 0 }),
    ).toThrowError(AppError);
  });

  it('rejects more than the maximum selections', () => {
    expect(() =>
      priceOrder({ lines: [{ productId: 'p-flat', quantity: 1, modifierIds: ['m-med', 'm-shot', 'm-van'] }], products, groups, modifiers, taxRateBp: 0, serviceChargeBp: 0 }),
    ).toThrowError(AppError);
  });

  it('rejects an unavailable product', () => {
    try {
      priceOrder({ lines: [{ productId: 'p-86', quantity: 1, modifierIds: [] }], products, groups, modifiers, taxRateBp: 0, serviceChargeBp: 0 });
      throw new Error('expected an availability error');
    } catch (error) {
      expect((error as AppError).code).toBe('PRODUCT_UNAVAILABLE');
    }
  });

  it('rejects an unknown product', () => {
    expect(() =>
      priceOrder({ lines: [{ productId: 'nope', quantity: 1, modifierIds: [] }], products, groups, modifiers, taxRateBp: 0, serviceChargeBp: 0 }),
    ).toThrowError(AppError);
  });
});
