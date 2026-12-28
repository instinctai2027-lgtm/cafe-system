import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Database } from '@/db';
import {
  inventoryItems,
  modifierGroups,
  modifiers,
  productModifierGroups,
  productModifierPrices,
  products,
  recipes,
} from '@/db/schema';
import { assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import { writeAuditLog } from './audit';

/**
 * The choice groups behind every item: how a coffee is sweetened, what size it is,
 * whether the milk is oat.
 *
 * A group is a question ("التحويجة؟"), a modifier is an answer with a price
 * difference, and a product carries the groups that make sense for it. The till
 * renders whatever is linked here, so this screen is the only place that decides
 * what a cashier can choose.
 *
 * A modifier may also take stock off the shelf: an extra shot is 9 g of beans. That
 * is a recipe line with `modifierId` set, which the order path already deducts.
 */
export interface ModifierView {
  readonly id: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly priceDeltaMinor: number;
  readonly isDefault: boolean;
  readonly isActive: boolean;
  readonly sortOrder: number;
  readonly inventoryItemId: string | null;
  readonly inventoryItemName: string | null;
  readonly inventoryQuantityMilli: number | null;
}

export interface ModifierGroupView {
  readonly id: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly isRequired: boolean;
  readonly minSelect: number;
  readonly maxSelect: number;
  readonly isActive: boolean;
  readonly sortOrder: number;
  readonly modifiers: ModifierView[];
  readonly productIds: string[];
}

export interface InventoryOption {
  readonly id: string;
  readonly name: string;
  readonly unit: string;
}

function tenantOf(actor: SessionActor): string {
  return resolveTenantScope(actor, actor.tenantId);
}

export async function listModifierGroups(
  db: Database,
  params: { actor: SessionActor },
): Promise<ModifierGroupView[]> {
  const tenantId = tenantOf(params.actor);
  assertCan(params.actor, 'menu:manage');

  const groups = await db
    .select()
    .from(modifierGroups)
    .where(eq(modifierGroups.tenantId, tenantId))
    .orderBy(asc(modifierGroups.sortOrder), asc(modifierGroups.name));

  if (groups.length === 0) return [];

  const ids = groups.map((group) => group.id);
  const rows = await db
    .select({
      id: modifiers.id,
      groupId: modifiers.groupId,
      name: modifiers.name,
      nameAr: modifiers.nameAr,
      priceDeltaMinor: modifiers.priceDeltaMinor,
      isDefault: modifiers.isDefault,
      isActive: modifiers.isActive,
      sortOrder: modifiers.sortOrder,
      inventoryItemId: recipes.inventoryItemId,
      inventoryItemName: inventoryItems.name,
      inventoryQuantityMilli: recipes.quantityMilli,
    })
    .from(modifiers)
    .leftJoin(recipes, and(eq(recipes.modifierId, modifiers.id), eq(recipes.tenantId, tenantId)))
    .leftJoin(inventoryItems, eq(inventoryItems.id, recipes.inventoryItemId))
    .where(and(eq(modifiers.tenantId, tenantId), inArray(modifiers.groupId, ids)))
    .orderBy(asc(modifiers.sortOrder), asc(modifiers.name));

  const links = await db
    .select({ groupId: productModifierGroups.groupId, productId: productModifierGroups.productId })
    .from(productModifierGroups)
    .where(and(eq(productModifierGroups.tenantId, tenantId), inArray(productModifierGroups.groupId, ids)));

  const byGroup = new Map<string, ModifierView[]>();
  for (const row of rows) {
    const list = byGroup.get(row.groupId) ?? [];
    list.push({
      id: row.id,
      name: row.name,
      nameAr: row.nameAr,
      priceDeltaMinor: row.priceDeltaMinor,
      isDefault: row.isDefault,
      isActive: row.isActive,
      sortOrder: row.sortOrder,
      inventoryItemId: row.inventoryItemId,
      inventoryItemName: row.inventoryItemName,
      inventoryQuantityMilli: row.inventoryQuantityMilli,
    });
    byGroup.set(row.groupId, list);
  }

  return groups.map((group) => ({
    id: group.id,
    name: group.name,
    nameAr: group.nameAr,
    isRequired: group.isRequired,
    minSelect: group.minSelect,
    maxSelect: group.maxSelect,
    isActive: group.isActive,
    sortOrder: group.sortOrder,
    modifiers: byGroup.get(group.id) ?? [],
    productIds: links.filter((link) => link.groupId === group.id).map((link) => link.productId),
  }));
}

export async function listInventoryOptions(
  db: Database,
  params: { actor: SessionActor },
): Promise<InventoryOption[]> {
  const tenantId = tenantOf(params.actor);
  assertCan(params.actor, 'menu:manage');
  const rows = await db
    .select({ id: inventoryItems.id, name: inventoryItems.name, unit: inventoryItems.unit })
    .from(inventoryItems)
    .where(and(eq(inventoryItems.tenantId, tenantId), eq(inventoryItems.isActive, true)))
    .orderBy(asc(inventoryItems.name));
  const seen = new Set<string>();
  return rows.filter((row) => (seen.has(row.name) ? false : (seen.add(row.name), true)));
}


/**
 * A choice's stock impact is stored per product (`recipes.product_id` is required),
 * while the order path looks it up by the choice alone. So the row is written once
 * for each product that carries the group: the deduction then applies whichever of
 * them was sold.
 */
async function writeModifierStock(
  tx: Database,
  tenantId: string,
  groupId: string,
  modifierId: string,
  inventoryItemId: string | null,
  quantityMilli: number | null,
): Promise<void> {
  await tx.delete(recipes).where(and(eq(recipes.tenantId, tenantId), eq(recipes.modifierId, modifierId)));
  if (!inventoryItemId || !quantityMilli || quantityMilli <= 0) return;

  const linked = await tx
    .select({ productId: productModifierGroups.productId })
    .from(productModifierGroups)
    .where(and(eq(productModifierGroups.tenantId, tenantId), eq(productModifierGroups.groupId, groupId)));
  if (linked.length === 0) {
    throw errors.validation('Link this group to an item first, then say what the choice takes from stock.', [
      { field: 'inventoryItemId', message: 'No product uses this group yet' },
    ]);
  }
  await tx.insert(recipes).values(
    linked.map((row) => ({
      tenantId,
      productId: row.productId,
      modifierId,
      inventoryItemId,
      quantityMilli,
    })),
  );
}

/**
 * Keeps "required" and "how many at least" telling the same story.
 *
 * A required group with a minimum of zero is a contradiction - it says the
 * customer must choose and that choosing nothing is fine - and the database
 * refuses it. The screen's form can still send that pair (the box is ticked and
 * the number left at zero), so the pair is settled here: a required group asks
 * for at least one, and a group that asks for at least one is required.
 */
function normaliseSelection(params: {
  isRequired?: boolean;
  minSelect?: number;
  maxSelect?: number;
}): { isRequired: boolean; minSelect: number; maxSelect: number } {
  const maxSelect = Math.max(1, Math.trunc(params.maxSelect ?? 1));
  const wantedMin = Math.max(0, Math.trunc(params.minSelect ?? 0));
  const isRequired = params.isRequired === true || wantedMin > 0;
  const minSelect = isRequired ? Math.max(1, wantedMin) : wantedMin;
  if (minSelect > maxSelect) {
    throw errors.validation('The minimum cannot be larger than the maximum.', [
      { field: 'minSelect', message: 'min > max' },
    ]);
  }
  return { isRequired, minSelect, maxSelect };
}

export async function createGroup(
  db: Database,
  params: {
    actor: SessionActor;
    name: string;
    nameAr?: string | null;
    isRequired?: boolean;
    minSelect?: number;
    maxSelect?: number;
  },
): Promise<{ id: string }> {
  const tenantId = tenantOf(params.actor);
  assertCan(params.actor, 'menu:manage');
  const name = params.name.trim();
  if (name.length < 2) {
    throw errors.validation('Give the group a name.', [{ field: 'name', message: 'Too short' }]);
  }
  const selection = normaliseSelection({
    isRequired: params.isRequired,
    minSelect: params.minSelect,
    maxSelect: params.maxSelect,
  });
  const { minSelect, maxSelect } = selection;
  const existing = await db
    .select({ id: modifierGroups.id })
    .from(modifierGroups)
    .where(and(eq(modifierGroups.tenantId, tenantId), eq(modifierGroups.name, name)))
    .limit(1);
  if (existing[0]) throw errors.conflict('A group with that name already exists.');

  const inserted = await db
    .insert(modifierGroups)
    .values({
      tenantId,
      name,
      nameAr: params.nameAr?.trim() || null,
      isRequired: selection.isRequired,
      minSelect,
      maxSelect,
      sortOrder: 100,
    })
    .returning({ id: modifierGroups.id });
  const row = inserted[0];
  if (!row) throw errors.conflict('The group was not saved.');
  await writeAuditLog(db, {
    tenantId,
    actorUserId: params.actor.userId,
    actorRole: params.actor.roles.map((role) => role.code).join(','),
    action: 'menu.modifier_group_created',
    entityType: 'modifier_group',
    entityId: row.id,
    after: { name, nameAr: params.nameAr ?? null, minSelect, maxSelect },
  });
  return row;
}

export async function updateGroup(
  db: Database,
  params: {
    actor: SessionActor;
    groupId: string;
    name?: string;
    nameAr?: string | null;
    isRequired?: boolean;
    minSelect?: number;
    maxSelect?: number;
    isActive?: boolean;
  },
): Promise<{ id: string }> {
  const tenantId = tenantOf(params.actor);
  assertCan(params.actor, 'menu:manage');
  const current = await db
    .select()
    .from(modifierGroups)
    .where(and(eq(modifierGroups.id, params.groupId), eq(modifierGroups.tenantId, tenantId)))
    .limit(1);
  const group = current[0];
  if (!group) throw errors.notFound('That group is not here.');

  // A group is only "required" when the customer has to pick something, so the
  // two fields are kept in step here rather than left to the database's check
  // constraint to reject.
  const selection = normaliseSelection({
    isRequired: params.isRequired ?? group.isRequired,
    minSelect: params.minSelect ?? group.minSelect,
    maxSelect: params.maxSelect ?? group.maxSelect,
  });
  const { minSelect, maxSelect } = selection;

  await db
    .update(modifierGroups)
    .set({
      name: params.name?.trim() || group.name,
      nameAr: params.nameAr === undefined ? group.nameAr : params.nameAr?.trim() || null,
      isRequired: selection.isRequired,
      minSelect,
      maxSelect,
      isActive: params.isActive ?? group.isActive,
      updatedAt: new Date(),
    })
    .where(eq(modifierGroups.id, params.groupId));
  return { id: params.groupId };
}

/** Removing a group removes its answers and unlinks it from every product. */
export async function deleteGroup(
  db: Database,
  params: { actor: SessionActor; groupId: string },
): Promise<{ removed: boolean }> {
  const tenantId = tenantOf(params.actor);
  assertCan(params.actor, 'menu:manage');
  const current = await db
    .select({ id: modifierGroups.id, name: modifierGroups.name })
    .from(modifierGroups)
    .where(and(eq(modifierGroups.id, params.groupId), eq(modifierGroups.tenantId, tenantId)))
    .limit(1);
  if (!current[0]) throw errors.notFound('That group is not here.');

  return db.transaction(async (tx) => {
    // A group an item still offers is not deleted: the item would be left asking
    // a question with no answers, and a required one would refuse every order on
    // that item. The screen takes it off the items first.
    const linked = await tx
      .select({ productId: productModifierGroups.productId })
      .from(productModifierGroups)
      .where(
        and(eq(productModifierGroups.tenantId, tenantId), eq(productModifierGroups.groupId, params.groupId)),
      );
    if (linked.length > 0) {
      throw errors.conflict(
        `This group is still on ${linked.length} item(s). Take it off them first, then delete it.`,
        [{ field: 'products', message: String(linked.length) }],
      );
    }

    const modifierRows = await tx
      .select({ id: modifiers.id })
      .from(modifiers)
      .where(and(eq(modifiers.tenantId, tenantId), eq(modifiers.groupId, params.groupId)));
    if (modifierRows.length) {
      await tx.delete(recipes).where(and(eq(recipes.tenantId, tenantId), inArray(recipes.modifierId, modifierRows.map((row) => row.id))));
      await tx.delete(modifiers).where(and(eq(modifiers.tenantId, tenantId), eq(modifiers.groupId, params.groupId)));
    }
    await tx
      .delete(productModifierGroups)
      .where(and(eq(productModifierGroups.tenantId, tenantId), eq(productModifierGroups.groupId, params.groupId)));
    await tx.delete(modifierGroups).where(eq(modifierGroups.id, params.groupId));
    await writeAuditLog(tx, {
      tenantId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(','),
      action: 'menu.modifier_group_deleted',
      entityType: 'modifier_group',
      entityId: params.groupId,
      before: { name: current[0]?.name ?? null },
    });
    return { removed: true };
  });
}

export async function createModifier(
  db: Database,
  params: {
    actor: SessionActor;
    groupId: string;
    name: string;
    nameAr?: string | null;
    priceDeltaMinor?: number;
    isDefault?: boolean;
    inventoryItemId?: string | null;
    inventoryQuantityMilli?: number | null;
  },
): Promise<{ id: string }> {
  const tenantId = tenantOf(params.actor);
  assertCan(params.actor, 'menu:manage');
  const group = await db
    .select({ id: modifierGroups.id })
    .from(modifierGroups)
    .where(and(eq(modifierGroups.id, params.groupId), eq(modifierGroups.tenantId, tenantId)))
    .limit(1);
  if (!group[0]) throw errors.notFound('That group is not here.');
  const name = params.name.trim();
  if (name.length < 1) {
    throw errors.validation('Give the choice a name.', [{ field: 'name', message: 'Required' }]);
  }

  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(modifiers)
      .values({
        tenantId,
        groupId: params.groupId,
        name,
        nameAr: params.nameAr?.trim() || null,
        priceDeltaMinor: params.priceDeltaMinor ?? 0,
        isDefault: params.isDefault ?? false,
        sortOrder: 100,
      })
      .returning({ id: modifiers.id });
    const row = inserted[0];
    if (!row) throw errors.conflict('The choice was not saved.');

    await writeModifierStock(
      tx as unknown as Database,
      tenantId,
      params.groupId,
      row.id,
      params.inventoryItemId ?? null,
      params.inventoryQuantityMilli ?? null,
    );
    return row;
  });
}

export async function updateModifier(
  db: Database,
  params: {
    actor: SessionActor;
    modifierId: string;
    name?: string;
    nameAr?: string | null;
    priceDeltaMinor?: number;
    isDefault?: boolean;
    isActive?: boolean;
    inventoryItemId?: string | null;
    inventoryQuantityMilli?: number | null;
  },
): Promise<{ id: string }> {
  const tenantId = tenantOf(params.actor);
  assertCan(params.actor, 'menu:manage');
  const current = await db
    .select()
    .from(modifiers)
    .where(and(eq(modifiers.id, params.modifierId), eq(modifiers.tenantId, tenantId)))
    .limit(1);
  const modifier = current[0];
  if (!modifier) throw errors.notFound('That choice is not here.');

  return db.transaction(async (tx) => {
    await tx
      .update(modifiers)
      .set({
        name: params.name?.trim() || modifier.name,
        nameAr: params.nameAr === undefined ? modifier.nameAr : params.nameAr?.trim() || null,
        priceDeltaMinor: params.priceDeltaMinor ?? modifier.priceDeltaMinor,
        isDefault: params.isDefault ?? modifier.isDefault,
        isActive: params.isActive ?? modifier.isActive,
        updatedAt: new Date(),
      })
      .where(eq(modifiers.id, params.modifierId));

    if (params.inventoryItemId !== undefined || params.inventoryQuantityMilli !== undefined) {
      await writeModifierStock(
        tx as unknown as Database,
        tenantId,
        modifier.groupId,
        params.modifierId,
        params.inventoryItemId ?? null,
        params.inventoryQuantityMilli ?? null,
      );
    }
    return { id: params.modifierId };
  });
}

export async function deleteModifier(
  db: Database,
  params: { actor: SessionActor; modifierId: string },
): Promise<{ removed: boolean }> {
  const tenantId = tenantOf(params.actor);
  assertCan(params.actor, 'menu:manage');
  await db.transaction(async (tx) => {
    await tx.delete(recipes).where(and(eq(recipes.tenantId, tenantId), eq(recipes.modifierId, params.modifierId)));
    await tx.delete(modifiers).where(and(eq(modifiers.id, params.modifierId), eq(modifiers.tenantId, tenantId)));
  });
  return { removed: true };
}

/** Which groups a product offers. The whole list is replaced, so the screen is the truth. */
export async function setProductGroups(
  db: Database,
  params: { actor: SessionActor; productId: string; groupIds: string[] },
): Promise<{ productId: string; groupIds: string[] }> {
  const tenantId = tenantOf(params.actor);
  assertCan(params.actor, 'menu:manage');
  const product = await db
    .select({ id: products.id })
    .from(products)
    .where(and(eq(products.id, params.productId), eq(products.tenantId, tenantId)))
    .limit(1);
  if (!product[0]) throw errors.notFound('That item is not on this menu.');

  const unique = [...new Set(params.groupIds)];
  if (unique.length) {
    const found = await db
      .select({ id: modifierGroups.id })
      .from(modifierGroups)
      .where(and(eq(modifierGroups.tenantId, tenantId), inArray(modifierGroups.id, unique)));
    if (found.length !== unique.length) throw errors.validation('One of those groups is not here.');
  }

  await db.transaction(async (tx) => {
    await tx
      .delete(productModifierGroups)
      .where(and(eq(productModifierGroups.tenantId, tenantId), eq(productModifierGroups.productId, params.productId)));
    if (unique.length) {
      await tx.insert(productModifierGroups).values(
        unique.map((groupId, index) => ({ tenantId, productId: params.productId, groupId, sortOrder: index })),
      );
    }
  });
  return { productId: params.productId, groupIds: unique };
}

/**
 * What each option costs on one item.
 *
 * The option keeps its own price as the default for every item that offers it;
 * this is the item's own answer, and the bill uses it.
 */
export async function setProductModifierPrices(
  db: Database,
  params: {
    actor: SessionActor;
    productId: string;
    prices: { modifierId: string; priceDeltaMinor: number }[];
  },
): Promise<{ productId: string; prices: { modifierId: string; priceDeltaMinor: number }[] }> {
  const tenantId = tenantOf(params.actor);
  assertCan(params.actor, 'menu:manage');
  const product = await db
    .select({ id: products.id })
    .from(products)
    .where(and(eq(products.id, params.productId), eq(products.tenantId, tenantId)))
    .limit(1);
  if (!product[0]) throw errors.notFound('That item is not on this menu.');

  const wanted = new Map<string, number>();
  for (const entry of params.prices) wanted.set(entry.modifierId, entry.priceDeltaMinor);
  const ids = [...wanted.keys()];

  if (ids.length > 0) {
    // Only options the item actually offers: a price for an option it does not
    // show would be a number nobody can see or change.
    const offered = await db
      .select({ id: modifiers.id })
      .from(modifiers)
      .innerJoin(productModifierGroups, eq(productModifierGroups.groupId, modifiers.groupId))
      .where(
        and(
          eq(modifiers.tenantId, tenantId),
          eq(productModifierGroups.tenantId, tenantId),
          eq(productModifierGroups.productId, params.productId),
          inArray(modifiers.id, ids),
        ),
      );
    if (offered.length !== ids.length) {
      throw errors.validation('One of those options is not on this item.');
    }
  }

  await db.transaction(async (tx) => {
    await tx
      .delete(productModifierPrices)
      .where(
        and(
          eq(productModifierPrices.tenantId, tenantId),
          eq(productModifierPrices.productId, params.productId),
        ),
      );
    if (ids.length > 0) {
      await tx.insert(productModifierPrices).values(
        ids.map((modifierId) => ({
          tenantId,
          productId: params.productId,
          modifierId,
          priceDeltaMinor: wanted.get(modifierId) ?? 0,
        })),
      );
    }
  });

  return {
    productId: params.productId,
    prices: ids.map((modifierId) => ({ modifierId, priceDeltaMinor: wanted.get(modifierId) ?? 0 })),
  };
}

/** Item -> option -> price, for the menu screen. */
export async function productModifierPriceMap(
  db: Database,
  params: { actor: SessionActor },
): Promise<Record<string, Record<string, number>>> {
  const tenantId = tenantOf(params.actor);
  const rows = await db
    .select({
      productId: productModifierPrices.productId,
      modifierId: productModifierPrices.modifierId,
      priceDeltaMinor: productModifierPrices.priceDeltaMinor,
    })
    .from(productModifierPrices)
    .where(eq(productModifierPrices.tenantId, tenantId));
  const map: Record<string, Record<string, number>> = {};
  for (const row of rows) {
    map[row.productId] ??= {};
    map[row.productId]![row.modifierId] = row.priceDeltaMinor;
  }
  return map;
}

/** Groups per product, for the menu screen. */
export async function productGroupMap(
  db: Database,
  params: { actor: SessionActor },
): Promise<Record<string, string[]>> {
  const tenantId = tenantOf(params.actor);
  const rows = await db
    .select({ productId: productModifierGroups.productId, groupId: productModifierGroups.groupId })
    .from(productModifierGroups)
    .where(eq(productModifierGroups.tenantId, tenantId));
  const map: Record<string, string[]> = {};
  for (const row of rows) {
    map[row.productId] = [...(map[row.productId] ?? []), row.groupId];
  }
  return map;
}
