import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { inventoryItems, products, recipes } from '@/db/schema';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';

/**
 * The recipe book: what each menu item takes off the shelf when it is sold.
 *
 * Without it the till sells and the stock never moves, so this is the link that makes
 * a stock count mean anything. Quantities are thousandths of the ingredient's own unit,
 * the same number the ledger deducts at sale time - one number, one meaning.
 */
export interface RecipeLineView {
  readonly id: string;
  readonly inventoryItemId: string;
  readonly itemName: string;
  readonly unit: string;
  readonly quantityMilli: number;
}

export interface RecipeProductView {
  readonly productId: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly basePriceMinor: number;
  readonly isActive: boolean;
  readonly lines: RecipeLineView[];
}

export async function listRecipeBook(
  db: Db,
  params: { actor: SessionActor },
): Promise<RecipeProductView[]> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertCan(params.actor, 'menu:manage');

  const productRows = await db
    .select({
      productId: products.id,
      name: products.name,
      nameAr: products.nameAr,
      basePriceMinor: products.basePriceMinor,
      isActive: products.isActive,
    })
    .from(products)
    .where(and(eq(products.tenantId, tenantId), eq(products.isActive, true)))
    .orderBy(products.name);

  const lineRows = await db
    .select({
      id: recipes.id,
      productId: recipes.productId,
      inventoryItemId: recipes.inventoryItemId,
      itemName: inventoryItems.name,
      unit: inventoryItems.unit,
      quantityMilli: recipes.quantityMilli,
    })
    .from(recipes)
    .innerJoin(inventoryItems, eq(inventoryItems.id, recipes.inventoryItemId))
    .where(and(eq(recipes.tenantId, tenantId), sql`${recipes.modifierId} is null`));

  const byProduct = new Map<string, RecipeLineView[]>();
  for (const line of lineRows) {
    const list = byProduct.get(line.productId) ?? [];
    list.push({
      id: line.id,
      inventoryItemId: line.inventoryItemId,
      itemName: line.itemName,
      unit: line.unit,
      quantityMilli: line.quantityMilli,
    });
    byProduct.set(line.productId, list);
  }

  return productRows.map((product) => ({
    ...product,
    lines: (byProduct.get(product.productId) ?? []).sort((a, b) => a.itemName.localeCompare(b.itemName)),
  }));
}

/**
 * Adds or replaces one ingredient on a product's recipe.
 *
 * The product and the ingredient must both belong to this organisation; the database
 * would refuse otherwise, but the message a person reads should say what went wrong.
 */
export async function setRecipeLine(
  db: Db,
  params: {
    actor: SessionActor;
    branchId: string;
    productId: string;
    inventoryItemId: string;
    quantityMilli: number;
  },
): Promise<{ id: string }> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);
  assertCan(params.actor, 'menu:manage', params.branchId);

  if (!Number.isInteger(params.quantityMilli) || params.quantityMilli <= 0) {
    throw errors.validation('The quantity must be above zero.', [
      { field: 'quantityMilli', message: 'Invalid quantity' },
    ]);
  }

  const product = await db
    .select({ id: products.id })
    .from(products)
    .where(and(eq(products.id, params.productId), eq(products.tenantId, tenantId)))
    .limit(1);
  if (!product[0]) throw errors.notFound('That item is not on this menu.');

  const item = await db
    .select({ id: inventoryItems.id })
    .from(inventoryItems)
    .where(and(eq(inventoryItems.id, params.inventoryItemId), eq(inventoryItems.tenantId, tenantId)))
    .limit(1);
  if (!item[0]) throw errors.notFound('That ingredient is not in this stock.');

  const existing = await db
    .select({ id: recipes.id })
    .from(recipes)
    .where(
      and(
        eq(recipes.tenantId, tenantId),
        eq(recipes.productId, params.productId),
        eq(recipes.inventoryItemId, params.inventoryItemId),
        sql`${recipes.modifierId} is null`,
      ),
    )
    .limit(1);

  if (existing[0]) {
    await db
      .update(recipes)
      .set({ quantityMilli: params.quantityMilli })
      .where(eq(recipes.id, existing[0].id));
    return { id: existing[0].id };
  }

  const inserted = await db
    .insert(recipes)
    .values({
      tenantId,
      productId: params.productId,
      inventoryItemId: params.inventoryItemId,
      modifierId: null,
      quantityMilli: params.quantityMilli,
    })
    .returning({ id: recipes.id });
  const row = inserted[0];
  if (!row) throw errors.conflict('The recipe line was not saved.');
  return row;
}

export async function removeRecipeLine(
  db: Db,
  params: { actor: SessionActor; branchId: string; recipeId: string },
): Promise<{ removed: boolean }> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);
  assertCan(params.actor, 'menu:manage', params.branchId);

  await db.delete(recipes).where(and(eq(recipes.id, params.recipeId), eq(recipes.tenantId, tenantId)));
  return { removed: true };
}
