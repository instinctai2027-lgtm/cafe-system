import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '@/db';
import {
  branchProductOverrides,
  branches,
  categories,
  modifierGroups,
  modifiers,
  productModifierGroups,
  productModifierPrices,
  products,
} from '@/db/schema';
import type { Station } from '@/lib/orders/types';
import { withReadRetry } from '@/db/retry';

/**
 * Read model for the menu screens (waiter grid, QR menu, kiosk).
 *
 * One pass over the tables, with branch overrides already resolved, so the UI
 * never has to decide whether a product is 86'd or which price applies.
 */

export interface MenuModifierView {
  readonly id: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly priceDeltaMinor: number;
  readonly isDefault: boolean;
}

export interface MenuModifierGroupView {
  readonly id: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly isRequired: boolean;
  readonly minSelect: number;
  readonly maxSelect: number;
  readonly modifiers: readonly MenuModifierView[];
}

export interface MenuProductView {
  readonly id: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly sku: string;
  readonly description: string | null;
  readonly priceMinor: number;
  readonly isAvailable: boolean;
  readonly is86: boolean;
  readonly station: Station;
  readonly imageUrl: string | null;
  readonly modifierGroups: readonly MenuModifierGroupView[];
}

export interface MenuCategoryView {
  readonly id: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly products: readonly MenuProductView[];
}

/**
 * Public read entry point. Wrapped in the read-retry helper: a dropped
 * connection should cost a menu a moment, not a 500 in front of a customer.
 */
export async function getBranchMenu(
  db: Db,
  params: { tenantId: string; branchId: string },
): Promise<{ currency: string; categories: MenuCategoryView[] }> {
  return withReadRetry(() => loadBranchMenu(db, params));
}

async function loadBranchMenu(
  db: Db,
  params: { tenantId: string; branchId: string },
): Promise<{ currency: string; categories: MenuCategoryView[] }> {
  const categoryRows = await db
    .select()
    .from(categories)
    .where(and(eq(categories.tenantId, params.tenantId), eq(categories.isActive, true)))
    .orderBy(categories.sortOrder, categories.name);

  const productRows = await db
    .select({
      id: products.id,
      name: products.name,
      nameAr: products.nameAr,
      sku: products.sku,
      description: products.description,
      basePriceMinor: products.basePriceMinor,
      station: products.station,
      imageUrl: products.imageUrl,
      sortOrder: products.sortOrder,
      categoryId: products.categoryId,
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
        eq(branchProductOverrides.branchId, params.branchId),
        eq(branchProductOverrides.tenantId, params.tenantId),
      ),
    )
    .where(and(eq(products.tenantId, params.tenantId), eq(products.isActive, true)))
    .orderBy(products.sortOrder, products.name);

  const productIds = productRows.map((row) => row.id);

  const linkRows =
    productIds.length > 0
      ? await db
          .select({
            productId: productModifierGroups.productId,
            groupId: productModifierGroups.groupId,
          })
          .from(productModifierGroups)
          .where(
            and(
              eq(productModifierGroups.tenantId, params.tenantId),
              inArray(productModifierGroups.productId, productIds),
            ),
          )
      : [];

  const groupRows = await db
    .select()
    .from(modifierGroups)
    .where(and(eq(modifierGroups.tenantId, params.tenantId), eq(modifierGroups.isActive, true)))
    .orderBy(modifierGroups.sortOrder, modifierGroups.name);

  const modifierRows = await db
    .select()
    .from(modifiers)
    .where(and(eq(modifiers.tenantId, params.tenantId), eq(modifiers.isActive, true)))
    .orderBy(modifiers.sortOrder, modifiers.name);

  const modifiersByGroup = new Map<string, MenuModifierView[]>();
  for (const modifier of modifierRows) {
    const list = modifiersByGroup.get(modifier.groupId) ?? [];
    list.push({
      id: modifier.id,
      name: modifier.name,
      nameAr: modifier.nameAr,
      priceDeltaMinor: modifier.priceDeltaMinor,
      isDefault: modifier.isDefault,
    });
    modifiersByGroup.set(modifier.groupId, list);
  }

  const groupViews = new Map<string, MenuModifierGroupView>();
  for (const group of groupRows) {
    groupViews.set(group.id, {
      id: group.id,
      name: group.name,
      nameAr: group.nameAr,
      isRequired: group.isRequired,
      minSelect: group.minSelect,
      maxSelect: group.maxSelect,
      modifiers: modifiersByGroup.get(group.id) ?? [],
    });
  }

  const groupsByProduct = new Map<string, MenuModifierGroupView[]>();
  for (const link of linkRows) {
    const group = groupViews.get(link.groupId);
    if (!group) continue;
    const list = groupsByProduct.get(link.productId) ?? [];
    list.push(group);
    groupsByProduct.set(link.productId, list);
  }

  // An item may price an option differently from the group default; the till has
  // to show the price it will actually charge.
  const priceRows = await db
    .select({
      productId: productModifierPrices.productId,
      modifierId: productModifierPrices.modifierId,
      priceDeltaMinor: productModifierPrices.priceDeltaMinor,
    })
    .from(productModifierPrices)
    .where(eq(productModifierPrices.tenantId, params.tenantId));
  const priceByProduct = new Map<string, Map<string, number>>();
  for (const row of priceRows) {
    const list = priceByProduct.get(row.productId) ?? new Map<string, number>();
    list.set(row.modifierId, row.priceDeltaMinor);
    priceByProduct.set(row.productId, list);
  }

  const productsByCategory = new Map<string, MenuProductView[]>();
  for (const row of productRows) {
    const is86 = row.override86 ?? false;
    const view: MenuProductView = {
      id: row.id,
      name: row.name,
      nameAr: row.nameAr,
      sku: row.sku,
      description: row.description,
      priceMinor: row.overridePriceMinor ?? row.basePriceMinor,
      isAvailable: row.isActive && row.isAvailable && (row.overrideAvailable ?? true) && !is86,
      is86,
      station: row.station,
      imageUrl: row.imageUrl,
      modifierGroups: (groupsByProduct.get(row.id) ?? []).map((group) => {
        const own = priceByProduct.get(row.id);
        if (!own) return group;
        return {
          ...group,
          modifiers: group.modifiers.map((modifier) => ({
            ...modifier,
            priceDeltaMinor: own.get(modifier.id) ?? modifier.priceDeltaMinor,
          })),
        };
      }),
    };
    const list = productsByCategory.get(row.categoryId) ?? [];
    list.push(view);
    productsByCategory.set(row.categoryId, list);
  }

  const branchRows = await db
    .select({ currency: branches.currency })
    .from(branches)
    .where(and(eq(branches.id, params.branchId), eq(branches.tenantId, params.tenantId)))
    .limit(1);

  return {
    currency: branchRows[0]?.currency ?? 'EGP',
    categories: categoryRows.map((category) => ({
      id: category.id,
      name: category.name,
      nameAr: category.nameAr,
      products: productsByCategory.get(category.id) ?? [],
    })),
  };
}
