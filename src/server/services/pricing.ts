import { applyBasisPoints, multiplyMinor, sumMinor } from '@/lib/money';
import type { ModifierSnapshot, Station } from '@/lib/orders/types';
import { errors } from '@/server/errors';

/**
 * Price calculation.
 *
 * Pure functions: no database, no clock, no request. That is deliberate - this
 * is the code that decides what a customer owes, so it must be testable in
 * isolation and impossible to influence from the client. The caller supplies
 * the menu context it read from the database (with branch overrides already
 * applied) and receives the priced lines and totals.
 */

export interface MenuProductContext {
  readonly productId: string;
  readonly name: string;
  readonly nameAr?: string | null;
  readonly sku: string;
  readonly station: Station;
  readonly unitPriceMinor: number;
  readonly isAvailable: boolean;
  readonly groupIds: readonly string[];
}

export interface ModifierContext {
  readonly modifierId: string;
  readonly groupId: string;
  readonly groupName: string;
  readonly name: string;
  readonly priceDeltaMinor: number;
  readonly isActive: boolean;
}

export interface ModifierGroupContext {
  readonly groupId: string;
  readonly name: string;
  readonly isRequired: boolean;
  readonly minSelect: number;
  readonly maxSelect: number;
  readonly isActive: boolean;
}

export interface PriceLineInput {
  readonly productId: string;
  readonly quantity: number;
  readonly modifierIds: readonly string[];
  readonly notes?: string | null;
}

export interface PricedLine {
  readonly productId: string;
  readonly productName: string;
  readonly productNameAr: string | null;
  readonly sku: string;
  readonly station: Station;
  readonly unitPriceMinor: number;
  readonly quantity: number;
  readonly modifiers: readonly ModifierSnapshot[];
  readonly modifiersTotalMinor: number;
  readonly lineTotalMinor: number;
  readonly notes: string | null;
}

export interface PricedOrder {
  readonly lines: readonly PricedLine[];
  readonly subtotalMinor: number;
  readonly taxMinor: number;
  readonly serviceChargeMinor: number;
  readonly totalMinor: number;
}

export interface OrderTotalsInput {
  readonly subtotalMinor: number;
  readonly discountMinor?: number;
  readonly taxRateBp: number;
  readonly serviceChargeBp: number;
}

export interface OrderTotals {
  readonly subtotalMinor: number;
  readonly discountMinor: number;
  /** What the customer is actually buying, before tax and service. */
  readonly netSubtotalMinor: number;
  readonly taxMinor: number;
  readonly serviceChargeMinor: number;
  readonly totalMinor: number;
}

/**
 * The one place a bill's totals are worked out.
 *
 * Policy, in one sentence: the discount comes off the subtotal first, and tax and
 * service are charged on what is left. Charging tax on money the customer never
 * pays inflates the tax line, the receipt and the accountant's export at once, and
 * it made a discounted bill add up to more than the sum of its parts.
 *
 * Everything that changes a bill - creating it, discounting the order, discounting
 * a single line, editing it - goes through here, so the totals on the order, the
 * receipt, the Z report and the accounting export cannot drift apart. The rates
 * come from the branch, which is the only place they are configured.
 */
export function computeOrderTotals(input: OrderTotalsInput): OrderTotals {
  const subtotalMinor = Math.max(0, Math.trunc(input.subtotalMinor));
  const requestedDiscount = Math.max(0, Math.trunc(input.discountMinor ?? 0));
  const discountMinor = Math.min(requestedDiscount, subtotalMinor);
  const netSubtotalMinor = subtotalMinor - discountMinor;
  const taxMinor = applyBasisPoints(netSubtotalMinor, input.taxRateBp);
  const serviceChargeMinor = applyBasisPoints(netSubtotalMinor, input.serviceChargeBp);
  return {
    subtotalMinor,
    discountMinor,
    netSubtotalMinor,
    taxMinor,
    serviceChargeMinor,
    totalMinor: netSubtotalMinor + taxMinor + serviceChargeMinor,
  };
}

export interface PriceOrderParams {
  readonly lines: readonly PriceLineInput[];
  readonly products: ReadonlyMap<string, MenuProductContext>;
  readonly modifiers: ReadonlyMap<string, ModifierContext>;
  readonly groups: ReadonlyMap<string, ModifierGroupContext>;
  /** `${productId}:${modifierId}` -> the price this product gives the option. */
  readonly modifierPrices?: ReadonlyMap<string, number>;
  readonly taxRateBp: number;
  readonly serviceChargeBp: number;
}

export function priceOrder(params: PriceOrderParams): PricedOrder {
  const priced: PricedLine[] = [];

  params.lines.forEach((line, index) => {
    const product = params.products.get(line.productId);
    if (!product) {
      throw errors.productUnavailable('A product in this order is no longer on the menu.', [
        { field: `items.${index}.productId`, message: 'Unknown product', productId: line.productId },
      ]);
    }
    if (!product.isAvailable) {
      throw errors.productUnavailable(`${product.name} is not available right now.`, [
        {
          field: `items.${index}.productId`,
          message: 'Product is unavailable',
          productId: product.productId,
          productName: product.name,
        },
      ]);
    }

    const selections = resolveModifiers({
      product,
      groups: params.groups,
      modifierIds: line.modifierIds,
      modifiers: params.modifiers,
      prices: params.modifierPrices,
      lineIndex: index,
    });

    const modifiersTotalMinor = multiplyMinor(
      sumMinor(selections.map((m) => m.priceDeltaMinor)),
      line.quantity,
    );
    const unitPriceMinor = product.unitPriceMinor;
    const lineTotalMinor = multiplyMinor(unitPriceMinor, line.quantity) + modifiersTotalMinor;

    priced.push({
      productId: product.productId,
      productName: product.name,
      productNameAr: product.nameAr ?? null,
      sku: product.sku,
      station: product.station,
      unitPriceMinor,
      quantity: line.quantity,
      modifiers: selections,
      modifiersTotalMinor,
      lineTotalMinor,
      notes: line.notes ?? null,
    });
  });

  const subtotalMinor = sumMinor(priced.map((line) => line.lineTotalMinor));
  const totals = computeOrderTotals({
    subtotalMinor,
    discountMinor: 0,
    taxRateBp: params.taxRateBp,
    serviceChargeBp: params.serviceChargeBp,
  });

  return {
    lines: priced,
    subtotalMinor: totals.subtotalMinor,
    taxMinor: totals.taxMinor,
    serviceChargeMinor: totals.serviceChargeMinor,
    totalMinor: totals.totalMinor,
  };
}

interface ResolveModifiersParams {
  readonly product: MenuProductContext;
  readonly groups: ReadonlyMap<string, ModifierGroupContext>;
  readonly modifierIds: readonly string[];
  readonly modifiers: ReadonlyMap<string, ModifierContext>;
  readonly prices?: ReadonlyMap<string, number>;
  readonly lineIndex: number;
}

function resolveModifiers(params: ResolveModifiersParams): ModifierSnapshot[] {
  const { product, groups, modifiers, lineIndex } = params;
  const allowedGroupIds = new Set(product.groupIds);
  const seen = new Set<string>();
  const selections: ModifierSnapshot[] = [];
  const countsByGroup = new Map<string, number>();

  for (const modifierId of params.modifierIds) {
    if (seen.has(modifierId)) continue;
    seen.add(modifierId);
    const modifier = modifiers.get(modifierId);
    if (!modifier || !modifier.isActive) {
      throw errors.modifierInvalid('One of the selected options is not available.', [
        { field: `items.${lineIndex}.modifierIds`, message: 'Unknown or inactive modifier', modifierId },
      ]);
    }
    if (!allowedGroupIds.has(modifier.groupId)) {
      throw errors.modifierInvalid(`${modifier.name} is not an option for ${product.name}.`, [
        {
          field: `items.${lineIndex}.modifierIds`,
          message: 'Modifier does not belong to this product',
          modifierId,
          productId: product.productId,
        },
      ]);
    }
    const group = groups.get(modifier.groupId);
    if (!group || !group.isActive) {
      throw errors.modifierInvalid('One of the option groups is no longer available.', [
        { field: `items.${lineIndex}.modifierIds`, message: 'Inactive modifier group', groupId: modifier.groupId },
      ]);
    }
    countsByGroup.set(group.groupId, (countsByGroup.get(group.groupId) ?? 0) + 1);
    selections.push({
      modifierId: modifier.modifierId,
      groupId: modifier.groupId,
      groupName: group.name,
      name: modifier.name,
      priceDeltaMinor: params.prices?.get(`${product.productId}:${modifier.modifierId}`) ?? modifier.priceDeltaMinor,
    });
  }

  // Required groups must be satisfied, and no group may exceed its maximum.
  for (const groupId of product.groupIds) {
    const group = groups.get(groupId);
    if (!group || !group.isActive) continue;
    const count = countsByGroup.get(groupId) ?? 0;
    if (group.isRequired && count < Math.max(1, group.minSelect)) {
      throw errors.modifierInvalid(`${product.name} needs a choice for ${group.name}.`, [
        {
          field: `items.${lineIndex}.modifierIds`,
          message: 'Required modifier group not satisfied',
          groupId,
          groupName: group.name,
          minSelect: Math.max(1, group.minSelect),
        },
      ]);
    }
    if (count > 0 && count < group.minSelect) {
      throw errors.modifierInvalid(`Choose at least ${group.minSelect} options for ${group.name}.`, [
        { field: `items.${lineIndex}.modifierIds`, message: 'Below minimum selections', groupId, minSelect: group.minSelect },
      ]);
    }
    if (count > group.maxSelect) {
      throw errors.modifierInvalid(`Choose at most ${group.maxSelect} options for ${group.name}.`, [
        { field: `items.${lineIndex}.modifierIds`, message: 'Above maximum selections', groupId, maxSelect: group.maxSelect },
      ]);
    }
  }

  return selections;
}
