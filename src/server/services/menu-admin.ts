import { and, eq } from 'drizzle-orm';
import type { Database } from '@/db';
import { branchProductOverrides, categories, orderItems, productModifierGroups, products, recipes } from '@/db/schema';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import { writeAuditLog } from './audit';

/**
 * Branch-level menu control: 86 a product, change its price in one branch, or
 * put it back. Every change is an override row plus an audit entry, so the
 * tenant-level product stays untouched and the change is attributable.
 */
export async function updateBranchProduct(
  db: Database,
  params: {
    actor: SessionActor;
    branchId: string;
    productId: string;
    is86?: boolean;
    priceMinor?: number | null;
  },
): Promise<{ productId: string; priceMinor: number | null; is86: boolean }> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);
  assertCan(params.actor, 'menu:manage', params.branchId);

  const productRows = await db
    .select({ id: products.id, name: products.name })
    .from(products)
    .where(and(eq(products.id, params.productId), eq(products.tenantId, tenantId)))
    .limit(1);
  const product = productRows[0];
  if (!product) throw errors.notFound('Product not found.');

  const existingRows = await db
    .select()
    .from(branchProductOverrides)
    .where(
      and(
        eq(branchProductOverrides.tenantId, tenantId),
        eq(branchProductOverrides.branchId, params.branchId),
        eq(branchProductOverrides.productId, params.productId),
      ),
    )
    .limit(1);
  const existing = existingRows[0];

  const priceMinor = params.priceMinor === undefined ? (existing?.priceMinor ?? null) : params.priceMinor;
  const is86 = params.is86 === undefined ? (existing?.is86 ?? false) : params.is86;

  if (priceMinor !== null && (!Number.isInteger(priceMinor) || priceMinor < 0)) {
    throw errors.validation('Price must be a non-negative number of minor units.', [
      { field: 'priceMinor', message: 'Invalid price' },
    ]);
  }

  if (existing) {
    await db
      .update(branchProductOverrides)
      .set({ priceMinor, is86, updatedAt: new Date() })
      .where(eq(branchProductOverrides.id, existing.id));
  } else {
    await db.insert(branchProductOverrides).values({
      tenantId,
      branchId: params.branchId,
      productId: params.productId,
      priceMinor,
      is86,
      isAvailable: null,
    });
  }

  await writeAuditLog(db, {
    tenantId,
    branchId: params.branchId,
    actorUserId: params.actor.userId,
    actorRole: params.actor.roles.map((role) => role.code).join(','),
    action: 'menu.product_updated',
    entityType: 'product',
    entityId: params.productId,
    before: existing ? { priceMinor: existing.priceMinor, is86: existing.is86 } : null,
    after: { priceMinor, is86 },
    metadata: { productName: product.name },
  });

  return { productId: params.productId, priceMinor, is86 };
}

/**
 * Removing a menu item.
 *
 * A product that has been sold is never deleted: the order lines point at it and
 * the reports read them, so deleting it would leave a hole in last month's
 * numbers. It is hidden instead - gone from the till, the customer menu and the
 * printer, still there for the history. Only a product that was never sold is
 * really removed, and its own rows go with it.
 */
export async function deleteProduct(
  db: Database,
  params: { actor: SessionActor; branchId?: string; productId: string },
): Promise<{ deleted: boolean; hidden: boolean }> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  if (params.branchId) assertBranchAccess(params.actor, tenantId, params.branchId);
  assertCan(params.actor, 'menu:manage', params.branchId);

  const rows = await db
    .select({ id: products.id, name: products.name })
    .from(products)
    .where(and(eq(products.id, params.productId), eq(products.tenantId, tenantId)))
    .limit(1);
  const product = rows[0];
  if (!product) throw errors.notFound('Product not found.');

  const sold = await db
    .select({ id: orderItems.id })
    .from(orderItems)
    .where(and(eq(orderItems.tenantId, tenantId), eq(orderItems.productId, params.productId)))
    .limit(1);

  if (sold.length > 0) {
    await db
      .update(products)
      .set({ isActive: false, isAvailable: false, updatedAt: new Date() })
      .where(and(eq(products.id, params.productId), eq(products.tenantId, tenantId)));
    await writeAuditLog(db, {
      tenantId,
      branchId: params.branchId,
      actorUserId: params.actor.userId,
      action: 'menu.product_hidden',
      entityType: 'product',
      entityId: params.productId,
      metadata: { name: product.name, reason: 'sold before' },
    });
    return { deleted: false, hidden: true };
  }

  await db.transaction(async (tx) => {
    await tx
      .delete(productModifierGroups)
      .where(and(eq(productModifierGroups.tenantId, tenantId), eq(productModifierGroups.productId, params.productId)));
    await tx.delete(recipes).where(and(eq(recipes.tenantId, tenantId), eq(recipes.productId, params.productId)));
    await tx
      .delete(branchProductOverrides)
      .where(and(eq(branchProductOverrides.tenantId, tenantId), eq(branchProductOverrides.productId, params.productId)));
    await tx.delete(products).where(and(eq(products.id, params.productId), eq(products.tenantId, tenantId)));
  });
  await writeAuditLog(db, {
    tenantId,
    branchId: params.branchId,
    actorUserId: params.actor.userId,
    action: 'menu.product_deleted',
    entityType: 'product',
    entityId: params.productId,
    metadata: { name: product.name },
  });
  return { deleted: true, hidden: false };
}

/**
 * Removing a section.
 *
 * A section that still holds items is refused, with the count in the message:
 * deleting it would either take its items with it (and those may be on
 * yesterday's receipts) or leave them behind with no section to appear under.
 * An empty section is deleted outright.
 */
export async function deleteCategory(
  db: Database,
  params: { actor: SessionActor; branchId?: string; categoryId: string },
): Promise<{ deleted: boolean; hidden: boolean }> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  if (params.branchId) assertBranchAccess(params.actor, tenantId, params.branchId);
  assertCan(params.actor, 'menu:manage', params.branchId);

  const rows = await db
    .select({ id: categories.id, name: categories.name })
    .from(categories)
    .where(and(eq(categories.id, params.categoryId), eq(categories.tenantId, tenantId)))
    .limit(1);
  const category = rows[0];
  if (!category) throw errors.notFound('Section not found.');

  const inside = await db
    .select({ id: products.id })
    .from(products)
    .where(and(eq(products.tenantId, tenantId), eq(products.categoryId, params.categoryId)))
    .limit(1);

  if (inside.length > 0) {
    // Refused, not hidden: a section that disappears with its items still inside
    // leaves them in the database and nowhere on any screen - the exact kind of
    // orphan nobody can find again. The owner moves them, then deletes.
    const count = await db
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.tenantId, tenantId), eq(products.categoryId, params.categoryId)));
    throw errors.sectionNotEmpty(
      `This section still holds ${count.length} item(s). Move them to another section, or delete them, then delete the section.`,
      [{ field: 'items', message: String(count.length) }],
    );
  }

  await db.delete(categories).where(and(eq(categories.id, params.categoryId), eq(categories.tenantId, tenantId)));
  await writeAuditLog(db, {
    tenantId,
    branchId: params.branchId,
    actorUserId: params.actor.userId,
    action: 'menu.section_deleted',
    entityType: 'category',
    entityId: params.categoryId,
    metadata: { name: category.name },
  });
  return { deleted: true, hidden: false };
}
