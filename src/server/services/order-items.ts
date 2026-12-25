import { and, eq } from 'drizzle-orm';
import type { Database } from '@/db';
import { withTransaction } from '@/db';
import { orderItems, orders } from '@/db/schema';
import type { OrderItemStatus, OrderStatus } from '@/lib/orders/types';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import { writeAuditLog } from './audit';
import { loadOrderView, type OrderView } from './order-view';
import { enqueueOutboxEvent } from './outbox';

/**
 * Item-level preparation status for the kitchen and bar displays.
 *
 * An order can have a coffee on the bar and a sandwich in the kitchen, so items
 * move independently. The order's own status is then derived: when every live
 * item is READY the order is READY, when every live item is SERVED it is
 * SERVED. It never moves backwards, and it never skips a state.
 */

const ITEM_ORDER: readonly OrderItemStatus[] = ['PENDING', 'IN_PREP', 'READY', 'SERVED'];

const ALLOWED_FROM: Record<string, readonly OrderItemStatus[]> = {
  IN_PREP: ['PENDING'],
  READY: ['PENDING', 'IN_PREP'],
  SERVED: ['READY', 'SERVED'],
  CANCELLED: ['PENDING', 'IN_PREP', 'READY'],
};

export async function updateItemStatus(
  db: Database,
  params: {
    actor: SessionActor;
    orderId: string;
    itemId: string;
    status: OrderItemStatus;
    meta?: { ip?: string | null; userAgent?: string | null };
  },
): Promise<{ order: OrderView }> {
  return withTransaction(db, async (tx) => {
    const orderRows = await tx.select().from(orders).where(eq(orders.id, params.orderId)).for('update').limit(1);
    const order = orderRows[0];
    if (!order) throw errors.notFound('Order not found.');

    const tenantId = resolveTenantScope(params.actor, order.tenantId);
    assertBranchAccess(params.actor, tenantId, order.branchId);
    assertCan(params.actor, 'kitchen:update', order.branchId);

    if (['PAID', 'CANCELLED', 'VOID'].includes(order.status)) {
      throw errors.invalidTransition(`This order is ${order.status} and cannot be prepared.`);
    }

    const itemRows = await tx
      .select()
      .from(orderItems)
      .where(
        and(
          eq(orderItems.id, params.itemId),
          eq(orderItems.orderId, order.id),
          eq(orderItems.tenantId, tenantId),
        ),
      )
      .limit(1);
    const item = itemRows[0];
    if (!item) throw errors.notFound('Order item not found.');

    const allowed = ALLOWED_FROM[params.status] ?? [];
    if (!allowed.includes(item.status)) {
      throw errors.invalidTransition(`An item in ${item.status} cannot move to ${params.status}.`, [
        { field: 'status', message: 'Transition not allowed', from: item.status, to: params.status },
      ]);
    }

    const now = new Date();
    await tx.update(orderItems).set({ status: params.status, updatedAt: now }).where(eq(orderItems.id, item.id));

    const siblings = await tx
      .select({ status: orderItems.status })
      .from(orderItems)
      .where(and(eq(orderItems.orderId, order.id), eq(orderItems.tenantId, tenantId)));

    const live = siblings.filter((row) => row.status !== 'CANCELLED');
    const derived = deriveOrderStatus(live.map((row) => row.status));

    let updatedStatus: OrderStatus = order.status;
    if (derived && rank(derived) > rank(order.status)) {
      updatedStatus = derived;
      await tx
        .update(orders)
        .set({ status: derived, version: order.version + 1, updatedAt: now })
        .where(and(eq(orders.id, order.id), eq(orders.tenantId, tenantId)));
    }

    await writeAuditLog(tx, {
      tenantId,
      branchId: order.branchId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(','),
      action: 'order.item_status_changed',
      entityType: 'order_item',
      entityId: item.id,
      before: { status: item.status },
      after: { status: params.status, orderStatus: updatedStatus },
      ip: params.meta?.ip ?? null,
      userAgent: params.meta?.userAgent ?? null,
    });

    if (updatedStatus !== order.status) {
      await enqueueOutboxEvent(tx, {
        tenantId,
        branchId: order.branchId,
        type: updatedStatus === 'READY' ? 'order.ready' : 'order.status_changed',
        payload: {
          orderId: order.id,
          orderNumber: order.orderNumber,
          from: order.status,
          to: updatedStatus,
          totalMinor: order.totalMinor,
        },
      });
    }

    const view = await loadOrderView(tx, tenantId, order.id);
    if (!view) throw errors.internal('The order could not be reloaded.');
    return { order: view };
  });
}

function rank(status: OrderStatus): number {
  const order: OrderStatus[] = ['DRAFT', 'SUBMITTED', 'IN_PREP', 'READY', 'SERVED', 'PAID'];
  return order.indexOf(status);
}

function deriveOrderStatus(statuses: readonly OrderItemStatus[]): OrderStatus | null {
  if (statuses.length === 0) return null;
  const minimum = statuses.reduce<OrderItemStatus>(
    (lowest, current) => (ITEM_ORDER.indexOf(current) < ITEM_ORDER.indexOf(lowest) ? current : lowest),
    'SERVED',
  );
  if (minimum === 'SERVED') return 'SERVED';
  if (minimum === 'READY') return 'READY';
  if (minimum === 'IN_PREP') return 'IN_PREP';
  return null;
}
