import { and, eq, sql } from 'drizzle-orm';
import { netPaidSql } from '@/server/services/settled';
import type { Database, Db } from '@/db';
import { withTransaction } from '@/db';
import { branches, orderItems, orders, payments } from '@/db/schema';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import { writeAuditLog } from './audit';
import { verifyManagerPin } from './manager-approval';
import { loadOrderView, type OrderView } from './order-view';
import { computeOrderTotals } from './pricing';

/** The branch's tax and service rates, the only place they are configured. */
async function branchRates(db: Db, tenantId: string, branchId: string) {
  const rows = await db
    .select({ taxRateBp: branches.taxRateBp, serviceChargeBp: branches.serviceChargeBp })
    .from(branches)
    .where(and(eq(branches.id, branchId), eq(branches.tenantId, tenantId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw errors.notFound('Branch not found.');
  return row;
}

/**
 * Item-level discounts.
 *
 * "الشاي على حسابنا" is one item, not the whole bill. The discount lives on the
 * line, the line total shrinks, and the order subtotal is recomputed from the
 * lines - so the product-mix report shows what was actually taken for that item
 * instead of a fudged order total.
 *
 * Tax and service charge are not recomputed here, for the same reason the
 * order-level discount does not: they were snapshotted when the order was placed
 * and the receipt has to agree with what the customer was quoted.
 */

export const MANAGER_APPROVAL_THRESHOLD_BP = 1000; // 10 percent of the line

const DISCOUNTABLE_STATUSES = ['SUBMITTED', 'IN_PREP', 'READY', 'SERVED'] as const;

export interface ItemDiscountInput {
  readonly actor: SessionActor;
  readonly orderId: string;
  readonly itemId: string;
  readonly kind: 'PERCENT' | 'AMOUNT';
  /** Basis points for PERCENT, minor units for AMOUNT. */
  readonly value: number;
  readonly reason: string;
  readonly managerPin?: string;
  readonly meta?: { ip?: string | null; userAgent?: string | null };
}

function lineBaseMinor(item: { unitPriceMinor: number; quantity: number; modifiersTotalMinor: number }): number {
  return item.unitPriceMinor * item.quantity + item.modifiersTotalMinor;
}

function appliedAmount(baseMinor: number, kind: 'PERCENT' | 'AMOUNT', value: number): number {
  return kind === 'PERCENT' ? Math.floor((baseMinor * value) / 10_000) : value;
}

export async function applyItemDiscount(db: Database, input: ItemDiscountInput): Promise<OrderView> {
  if (!Number.isInteger(input.value) || input.value <= 0) {
    throw errors.validation('Enter a discount greater than zero.');
  }
  if (input.kind === 'PERCENT' && input.value > 10_000) {
    throw errors.validation('A discount cannot be more than 100 percent.');
  }
  if (input.reason.trim().length < 3) {
    throw errors.validation('Give a reason for the discount.');
  }

  return withTransaction(db, async (tx) => {
    const orderRows = await tx.select().from(orders).where(eq(orders.id, input.orderId)).for('update').limit(1);
    const order = orderRows[0];
    if (!order) throw errors.notFound('Order not found.');

    const tenantId = resolveTenantScope(input.actor, order.tenantId);
    assertBranchAccess(input.actor, tenantId, order.branchId);
    assertCan(input.actor, 'order:discount', order.branchId);

    if (!DISCOUNTABLE_STATUSES.includes(order.status as (typeof DISCOUNTABLE_STATUSES)[number])) {
      throw errors.conflict('Only a sent order can take a discount.');
    }

    const itemRows = await tx
      .select()
      .from(orderItems)
      .where(and(eq(orderItems.tenantId, tenantId), eq(orderItems.id, input.itemId), eq(orderItems.orderId, order.id)))
      .limit(1);
    const item = itemRows[0];
    if (!item) throw errors.notFound('That item is not on this order.');

    const base = lineBaseMinor(item);
    const applied = appliedAmount(base, input.kind, input.value);
    if (applied <= 0) throw errors.validation('That discount rounds to nothing.');
    if (applied > base) throw errors.validation('A discount cannot be larger than the line.');

    let approvedByUserId: string | null = null;
    const shareBp = base > 0 ? Math.floor((applied * 10_000) / base) : 0;
    if (shareBp > MANAGER_APPROVAL_THRESHOLD_BP) {
      if (!input.managerPin) throw errors.managerApprovalRequired('A discount this large needs a manager PIN.');
      const approval = await verifyManagerPin(tx, { tenantId, branchId: order.branchId, pin: input.managerPin });
      approvedByUserId = approval.managerUserId;
    }

    await tx
      .update(orderItems)
      .set({ discountMinor: applied, lineTotalMinor: base - applied, updatedAt: new Date() })
      .where(eq(orderItems.id, item.id));

    // The order subtotal is the sum of the lines; the order-level discount, tax and
    // service charge are untouched, so the receipt keeps the arithmetic it started with.
    const totals = (
      await tx.execute(sql`
        select coalesce(sum(line_total_minor), 0)::int as subtotal
        from order_items
        where tenant_id = ${tenantId} and order_id = ${order.id}
      `)
    ) as unknown as { rows: { subtotal: number }[] };
    const subtotalMinor = Number(totals.rows[0]?.subtotal ?? 0);
    // One rule for the whole bill: the discount comes off first, then tax and
    // service on what is left.
    const rates = await branchRates(tx, tenantId, order.branchId);
    const bill = computeOrderTotals({
      subtotalMinor,
      discountMinor: order.discountMinor,
      taxRateBp: rates.taxRateBp,
      serviceChargeBp: rates.serviceChargeBp,
    });
    const totalMinor = bill.totalMinor;

    const paidRows = await tx
      .select({ paid: netPaidSql })
      .from(payments)
      .where(and(eq(payments.tenantId, tenantId), eq(payments.orderId, order.id)));
    const paidMinor = paidRows[0]?.paid ?? 0;
    if (paidMinor > totalMinor) throw errors.conflict('This order is already paid beyond the new total. Refund first.');

    await tx
      .update(orders)
      .set({
        subtotalMinor,
        taxMinor: bill.taxMinor,
        serviceChargeMinor: bill.serviceChargeMinor,
        totalMinor,
        updatedAt: new Date(),
      })
      .where(and(eq(orders.id, order.id), eq(orders.tenantId, tenantId)));

    await writeAuditLog(tx, {
      tenantId,
      branchId: order.branchId,
      actorUserId: input.actor.userId,
      actorRole: input.actor.roles.map((role) => role.code).join(','),
      action: 'order.item_discount_applied',
      entityType: 'order_item',
      entityId: item.id,
      before: { discountMinor: item.discountMinor, lineTotalMinor: item.lineTotalMinor, orderTotalMinor: order.totalMinor },
      after: { discountMinor: applied, lineTotalMinor: base - applied, orderTotalMinor: totalMinor },
      metadata: { reason: input.reason.trim(), kind: input.kind, value: input.value, approvedByUserId },
      ip: input.meta?.ip ?? null,
      userAgent: input.meta?.userAgent ?? null,
    });

    const view = await loadOrderView(tx, tenantId, order.id);
    if (!view) throw errors.notFound('Order not found.');
    return view;
  });
}

export async function removeItemDiscount(
  db: Database,
  params: { actor: SessionActor; orderId: string; itemId: string; managerPin?: string; meta?: { ip?: string | null; userAgent?: string | null } },
): Promise<OrderView> {
  return withTransaction(db, async (tx) => {
    const orderRows = await tx.select().from(orders).where(eq(orders.id, params.orderId)).for('update').limit(1);
    const order = orderRows[0];
    if (!order) throw errors.notFound('Order not found.');

    const tenantId = resolveTenantScope(params.actor, order.tenantId);
    assertBranchAccess(params.actor, tenantId, order.branchId);
    assertCan(params.actor, 'order:discount', order.branchId);

    const itemRows = await tx
      .select()
      .from(orderItems)
      .where(and(eq(orderItems.tenantId, tenantId), eq(orderItems.id, params.itemId), eq(orderItems.orderId, order.id)))
      .limit(1);
    const item = itemRows[0];
    if (!item) throw errors.notFound('That item is not on this order.');
    if (item.discountMinor === 0) throw errors.conflict('That line has no discount.');

    const base = lineBaseMinor(item);
    const shareBp = base > 0 ? Math.floor((item.discountMinor * 10_000) / base) : 0;
    let approvedByUserId: string | null = null;
    if (shareBp > MANAGER_APPROVAL_THRESHOLD_BP) {
      if (!params.managerPin) throw errors.managerApprovalRequired('Removing a discount this large needs a manager PIN.');
      const approval = await verifyManagerPin(tx, { tenantId, branchId: order.branchId, pin: params.managerPin });
      approvedByUserId = approval.managerUserId;
    }

    await tx
      .update(orderItems)
      .set({ discountMinor: 0, lineTotalMinor: base, updatedAt: new Date() })
      .where(eq(orderItems.id, item.id));

    const totals = (
      await tx.execute(sql`
        select coalesce(sum(line_total_minor), 0)::int as subtotal
        from order_items
        where tenant_id = ${tenantId} and order_id = ${order.id}
      `)
    ) as unknown as { rows: { subtotal: number }[] };
    const subtotalMinor = Number(totals.rows[0]?.subtotal ?? 0);
    const rates = await branchRates(tx, tenantId, order.branchId);
    const bill = computeOrderTotals({
      subtotalMinor,
      discountMinor: order.discountMinor,
      taxRateBp: rates.taxRateBp,
      serviceChargeBp: rates.serviceChargeBp,
    });
    const totalMinor = bill.totalMinor;

    await tx
      .update(orders)
      .set({
        subtotalMinor,
        taxMinor: bill.taxMinor,
        serviceChargeMinor: bill.serviceChargeMinor,
        totalMinor,
        updatedAt: new Date(),
      })
      .where(and(eq(orders.id, order.id), eq(orders.tenantId, tenantId)));

    await writeAuditLog(tx, {
      tenantId,
      branchId: order.branchId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(','),
      action: 'order.item_discount_removed',
      entityType: 'order_item',
      entityId: item.id,
      before: { discountMinor: item.discountMinor, lineTotalMinor: item.lineTotalMinor },
      after: { discountMinor: 0, lineTotalMinor: base },
      metadata: { approvedByUserId },
      ip: params.meta?.ip ?? null,
      userAgent: params.meta?.userAgent ?? null,
    });

    const view = await loadOrderView(tx, tenantId, order.id);
    if (!view) throw errors.notFound('Order not found.');
    return view;
  });
}
