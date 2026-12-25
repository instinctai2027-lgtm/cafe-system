import { and, desc, eq, inArray, notInArray } from 'drizzle-orm';
import type { Db } from '@/db';
import { orderItems, orders } from '@/db/schema';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';

/**
 * Repeat the last order.
 *
 * The lines come back as they were rung up: product, quantity, modifiers and
 * notes. Prices and availability are deliberately not carried over - the client
 * re-reads them from the live menu, so a repeat never re-sells yesterday's price
 * or an 86'd product.
 */
export interface RepeatLine {
  readonly productId: string;
  readonly quantity: number;
  readonly modifierIds: string[];
  readonly notes: string | null;
}

export interface RepeatableOrder {
  readonly orderNumber: number;
  readonly placedAt: string | null;
  readonly lines: RepeatLine[];
}

export async function lastOrderForActor(
  db: Db,
  params: { actor: SessionActor; branchId: string },
): Promise<RepeatableOrder | null> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);
  assertCan(params.actor, 'order:create', params.branchId);

  const rows = await db
    .select({ id: orders.id, orderNumber: orders.orderNumber, placedAt: orders.placedAt })
    .from(orders)
    .where(
      and(
        eq(orders.tenantId, tenantId),
        eq(orders.branchId, params.branchId),
        eq(orders.createdByUserId, params.actor.userId),
        notInArray(orders.status, ['DRAFT', 'CANCELLED', 'VOID']),
      ),
    )
    .orderBy(desc(orders.createdAt))
    .limit(1);

  const order = rows[0];
  if (!order) return null;

  const items = await db
    .select({
      productId: orderItems.productId,
      quantity: orderItems.quantity,
      modifiersSnapshot: orderItems.modifiersSnapshot,
      notes: orderItems.notes,
    })
    .from(orderItems)
    .where(and(eq(orderItems.tenantId, tenantId), eq(orderItems.orderId, order.id)))
    .orderBy(orderItems.createdAt);

  return {
    orderNumber: order.orderNumber,
    placedAt: order.placedAt ? order.placedAt.toISOString() : null,
    lines: items.map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
      modifierIds: (item.modifiersSnapshot ?? []).map((modifier) => modifier.modifierId),
      notes: item.notes ?? null,
    })),
  };
}
