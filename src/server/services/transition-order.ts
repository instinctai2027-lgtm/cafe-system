import { and, eq, inArray, sql } from 'drizzle-orm';
import { netPaidSql } from '@/server/services/settled';
import type { Database, Db } from '@/db';
import { withTransaction } from '@/db';
import { branches, inventoryLedger, payments, orderItems, orders } from '@/db/schema';
import type { OrderItemStatus } from '@/lib/orders/types';
import { assertBranchAccess, assertCan, can, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import type { TransitionOrderInput } from '@/server/validation/orders';
import { writeAuditLog } from './audit';
import { computeRequirements } from './create-order';
import { deductStock, restockStock, type StockRequirements } from './inventory';
import { releaseTableIfIdle } from './table-status';
import { verifyManagerPin } from './manager-approval';
import { loadOrderView, type OrderView } from './order-view';
import { enqueueOutboxEvent, type OutboxEventType } from './outbox';
import { requireTransition, type TransitionRule } from './state-machine';
import type { RequestMeta } from './create-order';

/**
 * Order status transitions.
 *
 * The order row is locked with `SELECT ... FOR UPDATE` and the update is
 * guarded by the version it was read at, so two tablets tapping "ready" at the
 * same moment cannot both apply the change, and a stale screen gets a clear
 * 409 instead of silently overwriting newer work.
 */

export async function transitionOrder(
  db: Database,
  params: {
    actor: SessionActor;
    orderId: string;
    input: TransitionOrderInput;
    /** The receipt was scanned at the counter, which is what delivery requires. */
    viaScan?: boolean;
    meta?: RequestMeta;
  },
): Promise<{ order: OrderView }> {
  return withTransaction(db, async (tx) => {
    const orderRows = await tx
      .select()
      .from(orders)
      .where(eq(orders.id, params.orderId))
      .for('update')
      .limit(1);
    const order = orderRows[0];
    if (!order) throw errors.notFound('Order not found.');

    const tenantId = resolveTenantScope(params.actor, order.tenantId);
    assertBranchAccess(params.actor, tenantId, order.branchId);

    const rule = requireTransition(order.status, params.input.to);
    // A scan is the till's way of handing an order over, so taking the money is
    // enough authority for it: the cashier who is paid to hand the bag across the
    // counter does not need the floor's permission as well.
    /**
     * Handing an order over is one act, and two people stand where it happens:
     * the waiter at the table and the cashier at the counter. Both make the same
     * transition, once, for the whole order - the counter does not need the
     * floor's permission to give a customer their bag, and the floor does not
     * need the till's.
     */
    const handOver =
      rule.to === 'SERVED' && can(params.actor, 'order:pay', order.branchId);
    if (!(params.viaScan && rule.to === 'SERVED' && can(params.actor, 'order:pay', order.branchId)) && !handOver) {
      assertCan(params.actor, rule.permission, order.branchId);
    }

    if (params.input.expectedVersion && params.input.expectedVersion !== order.version) {
      throw errors.versionConflict();
    }

    /**
     * Handing an order over needs the receipt in the cashier's hand.
     *
     * The branch decides, and it applies to counter pickups: with the setting on,
     * a takeaway order cannot be handed over without its receipt being scanned,
     * so the paper (or the customer's phone) is what proves the order left the
     * counter. Serving a table is the waiter's own act and stays as it was, and a
     * branch that turns the setting off gets the ordinary manual button back.
     */
    if (rule.to === 'SERVED' && !params.viaScan && order.serviceType === 'TAKEAWAY') {
      const branchRows = await tx
        .select({ scanRequired: branches.deliveryScanRequired })
        .from(branches)
        .where(and(eq(branches.id, order.branchId), eq(branches.tenantId, tenantId)))
        .limit(1);
      if (branchRows[0]?.scanRequired) {
        throw errors.conflict(
          'This branch hands orders over by scanning the receipt. Scan it to deliver the order.',
          [{ field: 'orderId', message: 'Delivery needs a scan' }],
        );
      }
    }

    // Cancelling keeps no sale, so money already taken has to go back first.
    if (rule.to === 'CANCELLED') {
      const held = await tx
        .select({ paid: netPaidSql })
        .from(payments)
        .where(and(eq(payments.tenantId, tenantId), eq(payments.orderId, order.id)));
      if ((held[0]?.paid ?? 0) > 0) {
        throw errors.conflict('This order has a payment on it. Refund it before cancelling.');
      }
    }

    if (rule.requiresManagerApproval) {
      if (!params.input.managerPin) throw errors.managerApprovalRequired();
      const manager = await verifyManagerPin(tx, {
        tenantId,
        branchId: order.branchId,
        pin: params.input.managerPin,
      });
      await writeAuditLog(tx, {
        tenantId,
        branchId: order.branchId,
        actorUserId: params.actor.userId,
        actorRole: params.actor.roles.map((role) => role.code).join(','),
        action: 'manager.approval',
        entityType: 'order',
        entityId: order.id,
        metadata: {
          approvedBy: manager.managerUserId,
          approvalFor: `${rule.from}->${rule.to}`,
          reason: params.input.reason ?? null,
        },
        ip: params.meta?.ip ?? null,
        userAgent: params.meta?.userAgent ?? null,
      });
    }

    const items = await tx
      .select()
      .from(orderItems)
      .where(and(eq(orderItems.tenantId, tenantId), eq(orderItems.orderId, order.id)));

    if (rule.from === 'DRAFT' && rule.to === 'SUBMITTED') {
      // A held draft takes stock only when it is actually sent to the kitchen.
      const requirements = await computeRequirements(
        tx,
        tenantId,
        items.map((item) => ({
          productId: item.productId,
          productName: item.productNameSnapshot,
          productNameAr: item.productNameArSnapshot,
          sku: item.skuSnapshot,
          station: item.station,
          unitPriceMinor: item.unitPriceMinor,
          quantity: item.quantity,
          modifiers: item.modifiersSnapshot,
          modifiersTotalMinor: item.modifiersTotalMinor,
          lineTotalMinor: item.lineTotalMinor,
          notes: item.notes,
        })),
      );
      await deductStock(
        tx,
        { tenantId, branchId: order.branchId, orderId: order.id, actorUserId: params.actor.userId },
        requirements,
        { note: `Order #${order.orderNumber}` },
      );
    }

    if (rule.restock) {
      await reverseStockForOrder(tx, {
        tenantId,
        branchId: order.branchId,
        orderId: order.id,
        actorUserId: params.actor.userId,
        note: `Order #${order.orderNumber} ${rule.to.toLowerCase()}`,
      });
    }

    const itemStatus = itemStatusFor(rule.to);
    if (itemStatus) {
      await tx
        .update(orderItems)
        .set({ status: itemStatus, updatedAt: new Date() })
        .where(
          and(
            eq(orderItems.tenantId, tenantId),
            eq(orderItems.orderId, order.id),
            inArray(orderItems.status, ['PENDING', 'IN_PREP', 'READY', 'SERVED']),
          ),
        );
    }

    const now = new Date();
    const updatedRows = await tx
      .update(orders)
      .set({
        status: rule.to,
        version: order.version + 1,
        updatedAt: now,
        placedAt: order.placedAt ?? (rule.to === 'SUBMITTED' ? now : null),
      })
      .where(and(eq(orders.id, order.id), eq(orders.tenantId, tenantId), eq(orders.version, order.version)))
      .returning();

    const updated = updatedRows[0];
    if (!updated) throw errors.versionConflict();

    // Cancelling or voiding ends the order, so the table stops being busy.
    if (rule.to === 'CANCELLED' || rule.to === 'VOID') {
      await releaseTableIfIdle(tx, { tenantId, tableId: order.tableId, now });
    }

    await writeAuditLog(tx, {
      tenantId,
      branchId: order.branchId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(','),
      action: 'order.status_changed',
      entityType: 'order',
      entityId: order.id,
      before: { status: order.status, version: order.version },
      after: { status: updated.status, version: updated.version },
      metadata: { reason: params.input.reason ?? null, transition: rule.label },
      ip: params.meta?.ip ?? null,
      userAgent: params.meta?.userAgent ?? null,
    });

    await enqueueOutboxEvent(tx, {
      tenantId,
      branchId: order.branchId,
      type: eventTypeFor(rule),
      payload: {
        orderId: order.id,
        orderNumber: order.orderNumber,
        branchId: order.branchId,
        from: rule.from,
        to: rule.to,
        totalMinor: order.totalMinor,
        currency: order.currency,
        items: items.map((item) => ({
          productId: item.productId,
          name: item.productNameSnapshot,
          quantity: item.quantity,
          station: item.station,
        })),
      },
    });

    const view = await loadOrderView(tx, tenantId, order.id);
    if (!view) throw errors.internal('The order could not be reloaded after the transition.');
    return { order: view };
  });
}

function itemStatusFor(status: TransitionRule['to']): OrderItemStatus | null {
  switch (status) {
    case 'IN_PREP':
      return 'IN_PREP';
    case 'READY':
      return 'READY';
    case 'SERVED':
    case 'PAID':
      return 'SERVED';
    case 'CANCELLED':
    case 'VOID':
      return 'CANCELLED';
    default:
      return null;
  }
}

function eventTypeFor(rule: TransitionRule): OutboxEventType {
  switch (rule.to) {
    case 'READY':
      return 'order.ready';
    case 'PAID':
      return 'order.paid';
    case 'CANCELLED':
      return 'order.cancelled';
    case 'VOID':
      return 'order.voided';
    default:
      return 'order.status_changed';
  }
}

/**
 * Returns the stock an order actually consumed.
 *
 * The amount comes from the ledger, not from the recipe table: recipes may have
 * been edited since the order was placed, and a cancellation must give back
 * exactly what was taken. Net position = deductions + reversals already
 * recorded, so cancelling twice cannot inflate stock.
 */
export async function reverseStockForOrder(
  db: Db,
  params: {
    tenantId: string;
    branchId: string;
    orderId: string;
    actorUserId: string | null;
    note?: string;
  },
): Promise<void> {
  const rows = await db
    .select({
      inventoryItemId: inventoryLedger.inventoryItemId,
      net: sql<number>`coalesce(sum(${inventoryLedger.deltaMilli}), 0)::int`,
    })
    .from(inventoryLedger)
    .where(and(eq(inventoryLedger.tenantId, params.tenantId), eq(inventoryLedger.orderId, params.orderId)))
    .groupBy(inventoryLedger.inventoryItemId);

  const requirements: StockRequirements = new Map();
  for (const row of rows) {
    if (row.net < 0) requirements.set(row.inventoryItemId, -row.net);
  }
  if (requirements.size === 0) return;

  await restockStock(
    db,
    {
      tenantId: params.tenantId,
      branchId: params.branchId,
      orderId: params.orderId,
      actorUserId: params.actorUserId,
    },
    requirements,
    'REVERSAL',
    params.note ?? 'Stock returned',
  );
}
