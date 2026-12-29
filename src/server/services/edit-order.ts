import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '@/db';
import { withTransaction } from '@/db';
import { orderItems, orders } from '@/db/schema';
import type { OrderStatus } from '@/lib/orders/types';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import type { EditOrderInput } from '@/server/validation/orders';
import { writeAuditLog } from './audit';
import { computeRequirements } from './create-order';
import { deductStock, restockStock } from './inventory';
import { loadBranchContext, loadMenuContext } from './menu-context';
import { loadOrderView, loadPaidMinor, type OrderView } from './order-view';
import { enqueueOutboxEvent } from './outbox';
import { refundOrderDifference } from './payments';
import { priceOrder } from './pricing';

/**
 * Editing an order that is already at the till.
 *
 * The customer changes their mind after the order is sent: one more coffee, no
 * sugar on the second, the sandwich they forgot. Today that means cancelling and
 * starting again, which burns an order number and makes the drawer disagree with
 * the kitchen.
 *
 * Rules this service keeps:
 * - It is the same order. Same number, same receipt, same row - only the items,
 *   the totals and the edit counter move.
 * - No manager PIN. The cashier standing in front of the customer is the one who
 *   hears the change; making them fetch a manager is how queues start.
 * - Money that has already been taken is not silently rewritten. An order with a
 *   completed payment is refused here and settled through the refund flow first.
 * - Stock follows the food: the old lines go back, the new lines come out, so the
 *   ledger keeps matching what left the shelf.
 * - Every edit leaves an audit entry with what the order said before and after,
 *   which is what the order's details screen shows as the edit log.
 */

/**
 * Everything except a cancelled or voided order can be edited.
 *
 * A paid order can be edited too: the customer pays, then adds a coffee, and the
 * difference is settled on the same order rather than by refunding the whole bill
 * and starting again. Money already taken is never rewritten silently - the
 * difference is given back as a refund or left as a balance to collect, and the
 * audit entry says which.
 */
const EDITABLE: readonly OrderStatus[] = ['DRAFT', 'SUBMITTED', 'IN_PREP', 'READY', 'SERVED', 'PAID'];

export interface EditOrderResult {
  readonly order: OrderView;
  /** What the change did to the bill, so the till can say it out loud. */
  readonly totalBeforeMinor: number;
  readonly totalAfterMinor: number;
  /** Money handed back because the bill shrank, and what is still owed. */
  readonly refundedMinor: number;
  readonly balanceDueMinor: number;
}

export async function editOrder(
  db: Database,
  params: {
    actor: SessionActor;
    orderId: string;
    input: EditOrderInput;
    meta?: { ip?: string | null; userAgent?: string | null };
  },
): Promise<EditOrderResult> {
  const rows = await db.select().from(orders).where(eq(orders.id, params.orderId)).limit(1);
  const found = rows[0];
  if (!found) throw errors.notFound('Order not found.');

  const tenantId = resolveTenantScope(params.actor, found.tenantId);
  assertBranchAccess(params.actor, tenantId, found.branchId);
  assertCan(params.actor, 'order:edit', found.branchId);

  if (!EDITABLE.includes(found.status)) {
    throw errors.conflict('This order can no longer be edited.', [
      { field: 'status', message: `Order is ${found.status}` },
    ]);
  }

  const branch = await loadBranchContext(db, found.branchId);

  const result = await withTransaction(db, async (tx) => {
    // Lock the order: two tills editing the same bill must not interleave, and
    // the version in the request is checked against the row we just locked.
    const lockedRows = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.tenantId, tenantId), eq(orders.id, params.orderId)))
      .for('update')
      .limit(1);
    const order = lockedRows[0];
    if (!order) throw errors.notFound('Order not found.');

    if (params.input.version !== undefined && params.input.version !== order.version) {
      throw errors.conflict('This order changed on another screen. Open it again before editing.', [
        { field: 'version', message: 'Stale version', expected: order.version },
      ]);
    }
    if (!EDITABLE.includes(order.status)) {
      throw errors.conflict('This order can no longer be edited.');
    }

    const paidBefore = (await loadPaidMinor(tx, tenantId, [order.id])).get(order.id) ?? 0;

    const existingItems = await tx
      .select()
      .from(orderItems)
      .where(and(eq(orderItems.tenantId, tenantId), eq(orderItems.orderId, order.id)));

    const menu = await loadMenuContext(
      tx,
      { id: order.branchId, tenantId },
      { productIds: params.input.items.map((item) => item.productId) },
    );
    const priced = priceOrder({
      lines: params.input.items,
      products: menu.products,
      modifiers: menu.modifiers,
      groups: menu.groups,
      modifierPrices: menu.modifierPrices,
      taxRateBp: branch.taxRateBp,
      serviceChargeBp: branch.serviceChargeBp,
    });

    if (
      params.input.expectedTotalMinor !== undefined &&
      params.input.expectedTotalMinor !== null &&
      params.input.expectedTotalMinor !== priced.totalMinor
    ) {
      throw errors.priceChanged(
        'Prices changed since this order was opened. Review the total and save again.',
        [
          {
            field: 'expectedTotalMinor',
            message: 'Total differs from the price on the device',
            expectedTotalMinor: params.input.expectedTotalMinor,
            actualTotalMinor: priced.totalMinor,
          },
        ],
      );
    }

    const now = new Date();

    // Stock: put the old lines back, take the new ones out. A draft never took
    // anything off the shelf, so it has nothing to give back.
    if (order.status !== 'DRAFT') {
      const before = await computeRequirements(
        tx,
        tenantId,
        existingItems.map((item) => ({
          productId: item.productId,
          quantity: item.quantity,
          modifiers: item.modifiersSnapshot,
        })) as never,
      );
      if (before.size > 0) {
        await restockStock(
          tx,
          { tenantId, branchId: order.branchId, orderId: order.id, actorUserId: params.actor.userId },
          before,
          'REVERSAL',
          `Order #${order.orderNumber} edited`,
        );
      }
      const after = await computeRequirements(tx, tenantId, priced.lines);
      if (after.size > 0) {
        await deductStock(
          tx,
          { tenantId, branchId: order.branchId, orderId: order.id, actorUserId: params.actor.userId },
          after,
          { note: `Order #${order.orderNumber} edited` },
        );
      }
    }

    await tx
      .delete(orderItems)
      .where(and(eq(orderItems.tenantId, tenantId), eq(orderItems.orderId, order.id)));

    await tx.insert(orderItems).values(
      priced.lines.map((line) => ({
        tenantId,
        branchId: order.branchId,
        orderId: order.id,
        productId: line.productId,
        productNameSnapshot: line.productName,
        productNameArSnapshot: line.productNameAr,
        skuSnapshot: line.sku,
        unitPriceMinor: line.unitPriceMinor,
        quantity: line.quantity,
        modifiersSnapshot: line.modifiers,
        modifiersTotalMinor: line.modifiersTotalMinor,
        lineTotalMinor: line.lineTotalMinor,
        notes: line.notes,
        station: line.station,
        status: 'PENDING' as const,
      })),
    );

    /**
     * The money follows the bill.
     *
     * Down: the difference goes back to the customer, through the payment that
     * took it, so the drawer and the shift report show it leaving.
     * Up: the order is owed the difference and stays open for it, which means a
     * paid order becomes payable again instead of sitting PAID with a balance.
     */
    const refundDueMinor = paidBefore > priced.totalMinor ? paidBefore - priced.totalMinor : 0;
    if (refundDueMinor > 0 && !params.input.managerPin) {
      throw errors.managerApprovalRequired(
        'Giving money back on a paid order needs a manager PIN.',
        [{ field: 'managerPin', message: 'Manager approval required', refundDueMinor }],
      );
    }
    const refund = refundDueMinor > 0
      ? await refundOrderDifference(tx, {
          tenantId,
          branchId: order.branchId,
          orderId: order.id,
          amountMinor: refundDueMinor,
          actorUserId: params.actor.userId,
          idempotencyBase: `edit-refund:${order.id}:${order.editCount + 1}`,
          managerPin: params.input.managerPin ?? '',
          reason: params.input.refundReason ?? null,
        })
      : { refundedMinor: 0, approvedByManagerUserId: '' };
    const refundedMinor = refund.refundedMinor;
    const paidAfter = paidBefore - refundedMinor;
    // A paid bill that grows stays paid: the sale is recognised, and the
    // difference shows as the order's due until the till collects it. Flipping it
    // back to SERVED used to drop it out of the day's takings while it waited.
    const nextStatus: OrderStatus = order.status;

    const updatedRows = await tx
      .update(orders)
      .set({
        status: nextStatus,
        subtotalMinor: priced.subtotalMinor,
        taxMinor: priced.taxMinor,
        serviceChargeMinor: priced.serviceChargeMinor,
        totalMinor: priced.totalMinor,
        notes: params.input.notes === undefined ? order.notes : params.input.notes,
        version: sql`${orders.version} + 1`,
        editedAt: now,
        editCount: sql`${orders.editCount} + 1`,
        updatedAt: now,
      })
      .where(and(eq(orders.tenantId, tenantId), eq(orders.id, order.id)))
      .returning();
    const updated = updatedRows[0];
    if (!updated) throw errors.internal('The order could not be updated.');

    await writeAuditLog(tx, {
      tenantId,
      branchId: order.branchId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(','),
      action: 'order.edited',
      entityType: 'order',
      entityId: order.id,
      before: {
        totalMinor: order.totalMinor,
        items: existingItems.map((item) => ({
          name: item.productNameSnapshot,
          quantity: item.quantity,
          lineTotalMinor: item.lineTotalMinor,
        })),
      },
      after: {
        totalMinor: updated.totalMinor,
        editCount: updated.editCount,
        items: priced.lines.map((line) => ({
          name: line.productName,
          quantity: line.quantity,
          lineTotalMinor: line.lineTotalMinor,
        })),
      },
      metadata: {
        totalDeltaMinor: updated.totalMinor - order.totalMinor,
        paidBeforeMinor: paidBefore,
        paidAfterMinor: paidAfter,
        refundedMinor,
        refundApprovedBy: refund.approvedByManagerUserId || null,
        refundReason: params.input.refundReason ?? null,
        balanceDueMinor: Math.max(0, updated.totalMinor - paidAfter),
        statusBefore: order.status,
        statusAfter: updated.status,
      },
      ip: params.meta?.ip ?? null,
      userAgent: params.meta?.userAgent ?? null,
    });

    await enqueueOutboxEvent(tx, {
      tenantId,
      branchId: order.branchId,
      type: 'order.edited',
      payload: {
        orderId: order.id,
        orderNumber: order.orderNumber,
        branchId: order.branchId,
        status: updated.status,
        totalMinor: updated.totalMinor,
        totalDeltaMinor: updated.totalMinor - order.totalMinor,
        editCount: updated.editCount,
        items: priced.lines.map((line) => ({
          productId: line.productId,
          name: line.productName,
          quantity: line.quantity,
          station: line.station,
        })),
      },
    });

    return {
      orderId: order.id,
      totalBeforeMinor: order.totalMinor,
      totalAfterMinor: updated.totalMinor,
      refundedMinor,
      balanceDueMinor: Math.max(0, updated.totalMinor - paidAfter),
    };
  });

  const view = await loadOrderView(db, tenantId, result.orderId);
  if (!view) throw errors.internal('The edited order could not be loaded.');

  return {
    order: view,
    totalBeforeMinor: result.totalBeforeMinor,
    totalAfterMinor: result.totalAfterMinor,
    refundedMinor: result.refundedMinor,
    balanceDueMinor: result.balanceDueMinor,
  };
}
