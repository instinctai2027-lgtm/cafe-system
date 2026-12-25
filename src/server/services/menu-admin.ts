import { and, eq } from 'drizzle-orm';
import type { Database } from '@/db';
import { branchProductOverrides, products } from '@/db/schema';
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
