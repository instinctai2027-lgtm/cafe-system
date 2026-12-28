import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '@/db';
import {
  branchProductOverrides,
  branches,
  modifierGroups,
  modifiers,
  organizations,
  productModifierGroups,
  productModifierPrices,
  products,
} from '@/db/schema';
import { errors } from '@/server/errors';
import type {
  MenuProductContext,
  ModifierContext,
  ModifierGroupContext,
} from './pricing';

/**
 * Reads the menu for one branch and resolves it into the pricing context.
 *
 * Branch overrides are applied here, once, so the rest of the system has a
 * single source of truth for "what does this product cost at this branch and
 * can it be sold right now".
 */

export interface BranchContext {
  readonly id: string;
  readonly tenantId: string;
  readonly name: string;
  readonly currency: string;
  readonly timezone: string;
  readonly taxRateBp: number;
  readonly serviceChargeBp: number;
  readonly isActive: boolean;
  readonly organizationActive: boolean;
}

export async function loadBranchContext(db: Db, branchId: string): Promise<BranchContext> {
  const rows = await db
    .select({
      id: branches.id,
      tenantId: branches.tenantId,
      name: branches.name,
      currency: branches.currency,
      timezone: branches.timezone,
      taxRateBp: branches.taxRateBp,
      serviceChargeBp: branches.serviceChargeBp,
      isActive: branches.isActive,
      organizationActive: organizations.isActive,
    })
    .from(branches)
    .innerJoin(organizations, eq(organizations.id, branches.tenantId))
    .where(eq(branches.id, branchId))
    .limit(1);

  const branch = rows[0];
  if (!branch) throw errors.notFound('Branch not found.');
  return branch;
}

export interface MenuContext {
  readonly products: Map<string, MenuProductContext>;
  readonly modifiers: Map<string, ModifierContext>;
  readonly groups: Map<string, ModifierGroupContext>;
  /** `${productId}:${modifierId}` -> what this product charges for the option. */
  readonly modifierPrices: Map<string, number>;
}

export async function loadMenuContext(
  db: Db,
  branch: Pick<BranchContext, 'id' | 'tenantId'>,
  options: { productIds?: readonly string[] } = {},
): Promise<MenuContext> {
  const productFilter = options.productIds
    ? and(eq(products.tenantId, branch.tenantId), inArray(products.id, [...options.productIds]))
    : eq(products.tenantId, branch.tenantId);

  const productRows = await db
    .select({
      id: products.id,
      name: products.name,
      nameAr: products.nameAr,
      sku: products.sku,
      station: products.station,
      basePriceMinor: products.basePriceMinor,
      isActive: products.isActive,
      isAvailable: products.isAvailable,
      overridePriceMinor: branchProductOverrides.priceMinor,
      overrideAvailable: branchProductOverrides.isAvailable,
      override86: branchProductOverrides.is86,
    })
    .from(products)
    .leftJoin(
      branchProductOverrides,
      and(
        eq(branchProductOverrides.productId, products.id),
        eq(branchProductOverrides.branchId, branch.id),
        eq(branchProductOverrides.tenantId, branch.tenantId),
      ),
    )
    .where(productFilter);

  const productIds = productRows.map((row) => row.id);
  const linkRows =
    productIds.length > 0
      ? await db
          .select({ productId: productModifierGroups.productId, groupId: productModifierGroups.groupId })
          .from(productModifierGroups)
          .where(
            and(
              eq(productModifierGroups.tenantId, branch.tenantId),
              inArray(productModifierGroups.productId, productIds),
            ),
          )
      : [];

  const groupsByProduct = new Map<string, string[]>();
  for (const link of linkRows) {
    const list = groupsByProduct.get(link.productId) ?? [];
    list.push(link.groupId);
    groupsByProduct.set(link.productId, list);
  }

  const productMap = new Map<string, MenuProductContext>();
  for (const row of productRows) {
    const is86 = row.override86 ?? false;
    const availableByOverride = row.overrideAvailable ?? true;
    productMap.set(row.id, {
      productId: row.id,
      name: row.name,
      nameAr: row.nameAr,
      sku: row.sku,
      station: row.station,
      unitPriceMinor: row.overridePriceMinor ?? row.basePriceMinor,
      isAvailable: row.isActive && row.isAvailable && availableByOverride && !is86,
      groupIds: groupsByProduct.get(row.id) ?? [],
    });
  }

  const groupRows = await db
    .select()
    .from(modifierGroups)
    .where(eq(modifierGroups.tenantId, branch.tenantId));

  const groupMap = new Map<string, ModifierGroupContext>();
  for (const group of groupRows) {
    groupMap.set(group.id, {
      groupId: group.id,
      name: group.name,
      isRequired: group.isRequired,
      minSelect: group.minSelect,
      maxSelect: group.maxSelect,
      isActive: group.isActive,
    });
  }

  const modifierRows = await db
    .select()
    .from(modifiers)
    .where(eq(modifiers.tenantId, branch.tenantId));

  const modifierMap = new Map<string, ModifierContext>();
  for (const modifier of modifierRows) {
    const group = groupMap.get(modifier.groupId);
    modifierMap.set(modifier.id, {
      modifierId: modifier.id,
      groupId: modifier.groupId,
      groupName: group?.name ?? 'Options',
      name: modifier.name,
      priceDeltaMinor: modifier.priceDeltaMinor,
      isActive: modifier.isActive,
    });
  }

  // An option can cost something different on each product that offers it; the
  // option's own price stays the default for every product without an entry.
  const priceRows = await db
    .select()
    .from(productModifierPrices)
    .where(eq(productModifierPrices.tenantId, branch.tenantId));

  const modifierPrices = new Map<string, number>();
  for (const row of priceRows) {
    modifierPrices.set(`${row.productId}:${row.modifierId}`, row.priceDeltaMinor);
  }

  return { products: productMap, modifiers: modifierMap, groups: groupMap, modifierPrices };
}
