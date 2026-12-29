import { and, eq, inArray } from 'drizzle-orm';
import type { Database } from '@/db';
import { withTransaction } from '@/db';
import { orderItems, orders } from '@/db/schema';
import type { OrderItemStatus, OrderStatus } from '@/lib/orders/types';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import { verifyManagerPin } from './manager-approval';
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

    // A bill paid at the till is PAID the moment it is rung up, and the food has
    // still to be made, so PAID is a normal state for a ticket on the board. Only
    // a cancelled or voided order has nothing left to prepare.
    if (['CANCELLED', 'VOID'].includes(order.status)) {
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

    // Delivery is one act for the whole order, done by the waiter or the cashier
    // at the counter. A station finishes lines; it never hands one cup over.
    if (params.status === 'SERVED') {
      throw errors.invalidTransition('An order is handed over once, from the floor or the till, not item by item.');
    }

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

/**
 * One button for the whole ticket.
 *
 * A barista makes the drinks of one order together and hands the tray over
 * together, so the station moves every item it owns in the ticket at once
 * instead of asking for a tap per cup. Delivery is not this screen's job: the
 * waiter (or the cashier at the counter) hands the order over once, and only
 * that moves the order to SERVED.
 */
export async function updateStationStatus(
  db: Database,
  params: {
    actor: SessionActor;
    orderId: string;
    stations: readonly string[];
    status: 'IN_PREP' | 'READY';
    /** Required to take a finished ticket back to in-progress. */
    managerPin?: string;
    reason?: string;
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

    if (['CANCELLED', 'VOID'].includes(order.status)) {
      throw errors.invalidTransition(`This order is ${order.status} and cannot be prepared.`);
    }

    const rows = await tx
      .select()
      .from(orderItems)
      .where(and(eq(orderItems.orderId, order.id), eq(orderItems.tenantId, tenantId)));

    const mine = rows.filter(
      (item) => params.stations.includes(item.station) && item.status !== 'CANCELLED' && item.status !== 'SERVED',
    );
    if (mine.length === 0) throw errors.notFound('This station has nothing left on the ticket.');

    /**
     * Undo: a finished ticket goes back on the board, with a manager's signature.
     *
     * A cook taps READY on the wrong ticket, or the pass finds a plate that is not
     * what the ticket says. Without this the only way back was to cancel and ring
     * the order again, which loses the ticket number and the kitchen's own history.
     * Money is not involved, but work already handed over is, so the move needs
     * approval and it is written down with who gave it.
     */
    const undo = params.status === 'IN_PREP';
    const undoable = undo ? mine.filter((item) => item.status === 'READY') : [];
    let undoApprovedBy: string | null = null;
    if (undoable.length > 0) {
      if (!params.managerPin) {
        throw errors.managerApprovalRequired(
          'Putting a finished ticket back needs a manager PIN.',
          [{ field: 'managerPin', message: 'Manager approval required', items: undoable.length }],
        );
      }
      const approval = await verifyManagerPin(tx, {
        tenantId,
        branchId: order.branchId,
        pin: params.managerPin,
      });
      undoApprovedBy = approval.managerUserId;
    }

    const allowed = undo
      ? (['PENDING', 'READY'] as readonly OrderItemStatus[])
      : (ALLOWED_FROM[params.status] ?? []);
    const moving = mine.filter((item) => allowed.includes(item.status));
    if (moving.length === 0) {
      /**
       * A second tap, or a retried request, is not an error.
       *
       * A ticket that is already where it was asked to go answers with the order
       * as it stands: the screen that double-fired, or the browser that retried a
       * request whose reply was lost, gets the same state instead of a red banner.
       * Only a move that genuinely cannot happen - PENDING straight to READY, for
       * example - is refused.
       */
      if (mine.every((item) => item.status === params.status)) {
        const view = await loadOrderView(tx, tenantId, order.id);
        if (!view) throw errors.internal('The order could not be loaded.');
        return { order: view };
      }
      throw errors.invalidTransition(`Nothing on this ticket can move to ${params.status}.`);
    }

    const now = new Date();
    await tx
      .update(orderItems)
      .set({ status: params.status, updatedAt: now })
      .where(
        and(
          eq(orderItems.orderId, order.id),
          eq(orderItems.tenantId, tenantId),
          inArray(
            orderItems.id,
            moving.map((item) => item.id),
          ),
        ),
      );

    const siblings = rows.map((item) =>
      moving.some((entry) => entry.id === item.id) ? { status: params.status } : { status: item.status },
    );
    const live = siblings.filter((row) => row.status !== 'CANCELLED');
    const derived = deriveOrderStatus(live.map((row) => row.status as OrderItemStatus));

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
      action: 'order.station_status_changed',
      entityType: 'order',
      entityId: order.id,
      // Per item, with what it was and what it became: this is the ticket's own
      // history, and a shift can be read back from it line by line.
      before: {
        station: params.stations.join(','),
        items: mine.map((item) => ({ id: item.id, status: item.status })),
      },
      after: {
        status: params.status,
        orderStatus: updatedStatus,
        items: moving.map((item) => ({ id: item.id, status: params.status })),
        ...(undoApprovedBy ? { undoApprovedBy, reason: params.reason ?? null } : {}),
      },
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
