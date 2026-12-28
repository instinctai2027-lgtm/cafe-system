import { and, eq, sql } from 'drizzle-orm';

import type { Database } from '@/db';
import { categories, products } from '@/db/schema';
import { assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import { writeAuditLog } from './audit';

/**
 * Building the menu.
 *
 * A branch manager or the owner adds the sections and the items a new cafe needs
 * before it can sell anything. Both are tenant-level records (the menu belongs to
 * the cafe, not to one branch), so this is `menu:manage` at tenant scope, and the
 * price on an item is the starting price a branch can override.
 */

export interface CategoryInput {
  readonly name: string;
  readonly nameAr?: string | null;
  readonly sortOrder?: number;
}

export async function createCategory(
  db: Database,
  params: { actor: SessionActor; input: CategoryInput },
): Promise<{ categoryId: string }> {
  assertCan(params.actor, 'menu:manage');
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  const name = params.input.name.trim();
  if (name.length < 2) throw errors.validation('The section needs a name.');

  return db.transaction(async (tx) => {
    // A second section with the same name is a mistake, not a server failure: it
    // is caught here so the screen can say so in the reader's language. Both
    // names count: a section called "حلويات" twice is the same mistake as
    // "Desserts" twice, and the till shows the Arabic one.
    const clash = await tx
      .select({ id: categories.id })
      .from(categories)
      .where(
        and(
          eq(categories.tenantId, tenantId),
          sql`lower(btrim(coalesce(${categories.name}, ''))) = lower(btrim(${name})) or lower(btrim(coalesce(${categories.nameAr}, ''))) = lower(btrim(${name}))`,
        ),
      )
      .limit(1);
    if (clash.length > 0) throw errors.sectionExists('A section with this name already exists.');

    const rows = await tx
      .insert(categories)
      .values({
        tenantId,
        name,
        nameAr: params.input.nameAr?.trim() || null,
        sortOrder: params.input.sortOrder ?? 0,
      })
      .returning({ id: categories.id });
    const categoryId = rows[0]!.id;

    await writeAuditLog(tx, {
      tenantId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(','),
      action: 'menu.category_created',
      entityType: 'category',
      entityId: categoryId,
      after: { name, nameAr: params.input.nameAr ?? null },
    });
    return { categoryId };
  });
}

export async function updateCategory(
  db: Database,
  params: {
    actor: SessionActor;
    categoryId: string;
    name?: string;
    nameAr?: string | null;
    sortOrder?: number;
    isActive?: boolean;
  },
): Promise<{ categoryId: string }> {
  assertCan(params.actor, 'menu:manage');
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);

  return db.transaction(async (tx) => {
    const beforeRows = await tx
      .select()
      .from(categories)
      .where(and(eq(categories.id, params.categoryId), eq(categories.tenantId, tenantId)))
      .limit(1);
    const before = beforeRows[0];
    if (!before) throw errors.notFound('Section not found.');

    const patch: Partial<typeof categories.$inferInsert> = { updatedAt: new Date() };
    if (params.name !== undefined) {
      const name = params.name.trim();
      if (name.length < 2) throw errors.validation('The section needs a name.');
      patch.name = name;
    }
    if (params.nameAr !== undefined) {
      const nameAr = params.nameAr?.trim() || null;
      // Renaming a section onto a name another section already uses is the same
      // mistake as creating it twice, and the Arabic name is what the till shows.
      if (nameAr) {
        const clash = await tx
          .select({ id: categories.id })
          .from(categories)
          .where(
            and(
              eq(categories.tenantId, tenantId),
              sql`${categories.id} <> ${params.categoryId}`,
              sql`lower(btrim(coalesce(${categories.nameAr}, ''))) = lower(btrim(${nameAr})) or lower(btrim(coalesce(${categories.name}, ''))) = lower(btrim(${nameAr}))`,
            ),
          )
          .limit(1);
        if (clash.length > 0) throw errors.sectionExists('A section with this name already exists.');
      }
      patch.nameAr = nameAr;
    }
    if (params.sortOrder !== undefined) patch.sortOrder = params.sortOrder;
    if (params.isActive !== undefined) patch.isActive = params.isActive;

    await tx.update(categories).set(patch).where(eq(categories.id, params.categoryId));

    await writeAuditLog(tx, {
      tenantId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(','),
      action: 'menu.category_updated',
      entityType: 'category',
      entityId: params.categoryId,
      before: { name: before.name, nameAr: before.nameAr, sortOrder: before.sortOrder, isActive: before.isActive },
      after: patch,
    });
    return { categoryId: params.categoryId };
  });
}

export interface ProductInput {
  readonly categoryId: string;
  readonly name: string;
  readonly nameAr?: string | null;
  readonly sku?: string | null;
  readonly description?: string | null;
  readonly basePriceMinor: number;
  readonly station?: 'KITCHEN' | 'BAR' | 'NONE';
  readonly imageUrl?: string | null;
  readonly sortOrder?: number;
}

export async function createProduct(
  db: Database,
  params: { actor: SessionActor; input: ProductInput },
): Promise<{ productId: string }> {
  assertCan(params.actor, 'menu:manage');
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  const name = params.input.name.trim();
  if (name.length < 2) throw errors.validation('The item needs a name.');
  if (!Number.isInteger(params.input.basePriceMinor) || params.input.basePriceMinor < 0) {
    throw errors.validation('The price must be a whole number of piastres, zero or more.');
  }

  return db.transaction(async (tx) => {
    const categoryRows = await tx
      .select({ id: categories.id })
      .from(categories)
      .where(and(eq(categories.id, params.input.categoryId), eq(categories.tenantId, tenantId)))
      .limit(1);
    if (!categoryRows[0]) throw errors.notFound('Section not found.');

    const sku = params.input.sku?.trim() || `SKU-${Date.now().toString(36).toUpperCase()}`;
    const rows = await tx
      .insert(products)
      .values({
        tenantId,
        categoryId: params.input.categoryId,
        name,
        nameAr: params.input.nameAr?.trim() || null,
        sku,
        description: params.input.description?.trim() || null,
        basePriceMinor: params.input.basePriceMinor,
        // A product with no station never reaches a screen: the kitchen and the
        // bar both filter on their own station, so NONE means the ticket is
        // silently lost. Kitchen is the safe default; the form lets it change.
        station: params.input.station && params.input.station !== 'NONE' ? params.input.station : 'KITCHEN',
        imageUrl: params.input.imageUrl?.trim() || null,
        sortOrder: params.input.sortOrder ?? 0,
      })
      .returning({ id: products.id });
    const productId = rows[0]!.id;

    await writeAuditLog(tx, {
      tenantId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(','),
      action: 'menu.product_created',
      entityType: 'product',
      entityId: productId,
      after: { name, categoryId: params.input.categoryId, basePriceMinor: params.input.basePriceMinor, sku },
    });
    return { productId };
  });
}

export async function updateProduct(
  db: Database,
  params: {
    actor: SessionActor;
    productId: string;
    name?: string;
    nameAr?: string | null;
    categoryId?: string;
    description?: string | null;
    basePriceMinor?: number;
    station?: 'KITCHEN' | 'BAR' | 'NONE';
    imageUrl?: string | null;
    isActive?: boolean;
    sortOrder?: number;
  },
): Promise<{ productId: string }> {
  assertCan(params.actor, 'menu:manage');
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);

  return db.transaction(async (tx) => {
    const beforeRows = await tx
      .select()
      .from(products)
      .where(and(eq(products.id, params.productId), eq(products.tenantId, tenantId)))
      .limit(1);
    const before = beforeRows[0];
    if (!before) throw errors.notFound('Item not found.');

    if (params.basePriceMinor !== undefined) {
      if (!Number.isInteger(params.basePriceMinor) || params.basePriceMinor < 0) {
        throw errors.validation('The price must be a whole number of piastres, zero or more.');
      }
    }

    const patch: Partial<typeof products.$inferInsert> = { updatedAt: new Date() };
    if (params.name !== undefined) patch.name = params.name.trim();
    if (params.nameAr !== undefined) patch.nameAr = params.nameAr?.trim() || null;
    if (params.categoryId !== undefined) {
      const categoryRows = await tx
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.id, params.categoryId), eq(categories.tenantId, tenantId)))
        .limit(1);
      if (!categoryRows[0]) throw errors.notFound('Section not found.');
      patch.categoryId = params.categoryId;
    }
    if (params.description !== undefined) patch.description = params.description?.trim() || null;
    if (params.basePriceMinor !== undefined) patch.basePriceMinor = params.basePriceMinor;
    if (params.station !== undefined) patch.station = params.station;
    if (params.imageUrl !== undefined) patch.imageUrl = params.imageUrl?.trim() || null;
    if (params.isActive !== undefined) patch.isActive = params.isActive;
    if (params.sortOrder !== undefined) patch.sortOrder = params.sortOrder;

    await tx.update(products).set(patch).where(eq(products.id, params.productId));

    await writeAuditLog(tx, {
      tenantId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(','),
      action: 'menu.product_updated',
      entityType: 'product',
      entityId: params.productId,
      before: {
        name: before.name,
        categoryId: before.categoryId,
        basePriceMinor: before.basePriceMinor,
        isActive: before.isActive,
      },
      after: patch,
    });
    return { productId: params.productId };
  });
}
