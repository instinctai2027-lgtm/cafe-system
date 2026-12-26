import { and, asc, eq } from 'drizzle-orm';

import type { Db } from '@/db';
import { displayState, orderItems, orders } from '@/db/schema';
import { assertBranchAccess } from '@/server/auth/actor';
import { requirePermission } from '@/server/auth/permissions';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';

/**
 * The customer-facing display.
 *
 * The cashier publishes the order they are working on; the screen behind the
 * counter reads that pointer and loads the order itself. The display therefore
 * shows exactly what the order says - never a copy that could drift - and the
 * pointer carries no customer data of its own.
 */

export async function publishDisplayOrder(
  db: Db,
  params: { actor: SessionActor; branchId: string; orderId: string | null },
): Promise<void> {
  requirePermission(params.actor, 'order:read', params.branchId);
  const tenantId = params.actor.tenantId ?? '';
  assertBranchAccess(params.actor, tenantId, params.branchId);

  if (params.orderId) {
    const rows = await db
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          eq(orders.id, params.orderId),
          eq(orders.tenantId, tenantId),
          eq(orders.branchId, params.branchId),
        ),
      )
      .limit(1);
    if (!rows[0]) throw errors.notFound('That order is not in this branch.');
  }

  await db
    .insert(displayState)
    .values({
      tenantId,
      branchId: params.branchId,
      orderId: params.orderId,
      updatedByUserId: params.actor.userId,
    })
    .onConflictDoUpdate({
      target: displayState.branchId,
      set: {
        orderId: params.orderId,
        updatedByUserId: params.actor.userId,
        updatedAt: new Date(),
      },
    });
}

export interface DisplayOrderView {
  readonly orderNumber: number;
  readonly currency: string;
  readonly status: string;
  readonly items: {
    name: string;
    quantity: number;
    unitMinor: number;
    lineTotalMinor: number;
    modifiers: string[];
  }[];
  readonly subtotalMinor: number;
  readonly discountMinor: number;
  readonly taxMinor: number;
  readonly serviceChargeMinor: number;
  readonly totalMinor: number;
}

export interface DisplayView {
  readonly publishedAt: string | null;
  readonly order: DisplayOrderView | null;
}

/**
 * What the screen should show for a branch.
 *
 * The order is read with a branch-scoped query, so a device cannot see another
 * branch's order even if the pointer were wrong. No customer name and no phone
 * number come back: the screen faces the room.
 */
export async function getDisplayView(
  db: Db,
  params: { tenantId: string; branchId: string },
): Promise<DisplayView> {
  const state = await db
    .select({ orderId: displayState.orderId, updatedAt: displayState.updatedAt })
    .from(displayState)
    .where(eq(displayState.branchId, params.branchId))
    .limit(1);

  const pointer = state[0];
  if (!pointer?.orderId) return { publishedAt: null, order: null };

  const rows = await db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      currency: orders.currency,
      status: orders.status,
      subtotalMinor: orders.subtotalMinor,
      discountMinor: orders.discountMinor,
      taxMinor: orders.taxMinor,
      serviceChargeMinor: orders.serviceChargeMinor,
      totalMinor: orders.totalMinor,
    })
    .from(orders)
    .where(
      and(
        eq(orders.id, pointer.orderId),
        eq(orders.tenantId, params.tenantId),
        eq(orders.branchId, params.branchId),
      ),
    )
    .limit(1);

  const order = rows[0];
  if (!order) return { publishedAt: null, order: null };

  const itemRows = await db
    .select({
      name: orderItems.productNameSnapshot,
      quantity: orderItems.quantity,
      unitMinor: orderItems.unitPriceMinor,
      lineTotalMinor: orderItems.lineTotalMinor,
      modifiers: orderItems.modifiersSnapshot,
    })
    .from(orderItems)
    .where(eq(orderItems.orderId, order.id))
    .orderBy(asc(orderItems.createdAt));

  return {
    publishedAt: pointer.updatedAt.toISOString(),
    order: {
      orderNumber: order.orderNumber,
      currency: order.currency,
      status: order.status,
      subtotalMinor: order.subtotalMinor,
      discountMinor: order.discountMinor,
      taxMinor: order.taxMinor,
      serviceChargeMinor: order.serviceChargeMinor,
      totalMinor: order.totalMinor,
      items: itemRows.map((item) => ({
        name: item.name,
        quantity: item.quantity,
        unitMinor: item.unitMinor,
        lineTotalMinor: item.lineTotalMinor,
        modifiers: (item.modifiers ?? []).map((modifier) => modifier.name).filter(Boolean),
      })),
    },
  };
}
