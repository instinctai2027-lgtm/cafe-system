import { and, eq, sql } from 'drizzle-orm';

import type { Database } from '@/db';
import { withTransaction } from '@/db';
import { branches, orderDiscounts, orders, payments, wallets } from '@/db/schema';
import { errors } from '@/server/errors';
import { debitWallet, redeemPoints } from './customer-ledger';
import { applyOrderDiscount } from './discounts';
import { loadOrderView, type OrderView } from './order-view';
import { enqueueOutboxEvent } from './outbox';

/**
 * Paying for an order on the customer's own page.
 *
 * Three ways, and only one of them moves money now:
 * - Cash: the order stays unpaid and the customer pays at the counter.
 * - Wallet: the balance is debited in the same transaction that records the
 *   payment, so a wallet order is paid the moment it is placed.
 * - Card: a placeholder. No gateway is connected in this build, so the choice is
 *   recorded and the money is taken at the counter - the screen says so instead
 *   of pretending a card was charged.
 *
 * A discount code and loyalty points can both come off the bill. The code is
 * applied first because it is the branch's own offer; points then come off what
 * is left, capped by the branch's limit on how much of an order points may cover.
 */
export type CustomerPaymentMethod = 'CASH' | 'WALLET' | 'CARD';

export interface CustomerCheckoutResult {
  readonly order: OrderView;
  /** What the customer still has to hand over at the counter. */
  readonly dueMinor: number;
  readonly paidMinor: number;
  readonly discountMinor: number;
  readonly pointsUsed: number;
  readonly paymentMethod: CustomerPaymentMethod;
  /** True when the money was actually taken (wallet), false when it is at the counter. */
  readonly settled: boolean;
}

export async function checkoutCustomerOrder(
  db: Database,
  params: {
    tenantId: string;
    customerId: string;
    orderId: string;
    paymentMethod: CustomerPaymentMethod;
    discountCode?: string | null;
    pointsToRedeem?: number | null;
  },
): Promise<CustomerCheckoutResult> {
  const orderRows = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, params.orderId), eq(orders.tenantId, params.tenantId)))
    .limit(1);
  const found = orderRows[0];
  if (!found) throw errors.notFound('Order not found.');
  if (found.customerId !== params.customerId) {
    throw errors.forbidden('This order belongs to another customer.');
  }
  if (found.status !== 'SUBMITTED') {
    throw errors.conflict('This order can no longer be paid from here.');
  }

  // The code first: it is the branch's own offer, and points are capped on what
  // is left after it.
  if (params.discountCode && params.discountCode.trim()) {
    await applyOrderDiscount(db, {
      customerScope: { tenantId: params.tenantId, customerId: params.customerId },
      orderId: params.orderId,
      code: params.discountCode.trim(),
    });
  }

  let pointsUsed = 0;
  if (params.pointsToRedeem && params.pointsToRedeem > 0) {
    pointsUsed = await applyPoints(db, {
      tenantId: params.tenantId,
      customerId: params.customerId,
      orderId: params.orderId,
      points: params.pointsToRedeem,
    });
  }

  await withTransaction(db, async (tx) => {
    const lockedRows = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.tenantId, params.tenantId), eq(orders.id, params.orderId)))
      .for('update')
      .limit(1);
    const order = lockedRows[0];
    if (!order) throw errors.notFound('Order not found.');

    const paidRows = await tx
      .select({
        paid: sql<number>`coalesce(sum(case when ${payments.refundOfPaymentId} is null then ${payments.amountMinor} else -${payments.amountMinor} end), 0)::int`,
      })
      .from(payments)
      .where(and(eq(payments.tenantId, params.tenantId), eq(payments.orderId, order.id), eq(payments.status, 'COMPLETED')));
    const paidBefore = paidRows[0]?.paid ?? 0;
    const due = Math.max(0, order.totalMinor - paidBefore);

    if (params.paymentMethod === 'WALLET' && due > 0) {
      await debitWallet(tx, {
        tenantId: params.tenantId,
        customerId: params.customerId,
        amountMinor: due,
        kind: 'PAYMENT',
        orderId: order.id,
        note: `Order #${order.orderNumber}`,
        idempotencyKey: `wallet-pay:${order.id}`,
      });

      await tx.insert(payments).values({
        tenantId: params.tenantId,
        branchId: order.branchId,
        orderId: order.id,
        shiftId: null,
        method: 'WALLET',
        status: 'COMPLETED',
        amountMinor: due,
        idempotencyKey: `wallet-pay:${order.id}`,
        createdByUserId: null,
        createdAt: new Date(),
        completedAt: new Date(),
      });

      await tx
        .update(orders)
        .set({ status: 'PAID', version: sql`${orders.version} + 1`, updatedAt: new Date() })
        .where(and(eq(orders.tenantId, params.tenantId), eq(orders.id, order.id)));

      await enqueueOutboxEvent(tx, {
        tenantId: params.tenantId,
        branchId: order.branchId,
        type: 'order.paid',
        payload: { orderId: order.id, orderNumber: order.orderNumber, amountMinor: due, method: 'WALLET' },
      });
    }

    return { paidMinor: paidBefore + (params.paymentMethod === 'WALLET' ? due : 0), due };
  });

  const view = await loadOrderView(db, params.tenantId, params.orderId);
  if (!view) throw errors.internal('The order could not be loaded after payment.');

  return {
    order: view,
    dueMinor: Math.max(0, view.totalMinor - view.paidMinor),
    paidMinor: view.paidMinor,
    discountMinor: view.discountMinor,
    pointsUsed,
    paymentMethod: params.paymentMethod,
    settled: view.paidMinor >= view.totalMinor && view.totalMinor > 0,
  };
}

/**
 * Points come off the bill as a discount, after the code and inside the branch's
 * cap. The balance is spent in the ledger, so the points and the money agree.
 */
async function applyPoints(
  db: Database,
  params: { tenantId: string; customerId: string; orderId: string; points: number },
): Promise<number> {
  const rows = await db
    .select({
      totalMinor: orders.totalMinor,
      discountMinor: orders.discountMinor,
      subtotalMinor: orders.subtotalMinor,
      branchId: orders.branchId,
      status: orders.status,
      customerId: orders.customerId,
    })
    .from(orders)
    .where(and(eq(orders.id, params.orderId), eq(orders.tenantId, params.tenantId)))
    .limit(1);
  const order = rows[0];
  if (!order) throw errors.notFound('Order not found.');
  if (order.customerId !== params.customerId) throw errors.forbidden('This order belongs to another customer.');

  const branchRows = await db
    .select({ pointValueMinor: branches.loyaltyPointValueMinor, maxRedeemBp: branches.loyaltyMaxRedeemBp })
    .from(branches)
    .where(and(eq(branches.id, order.branchId), eq(branches.tenantId, params.tenantId)))
    .limit(1);
  const pointValueMinor = branchRows[0]?.pointValueMinor ?? 0;
  const maxRedeemBp = branchRows[0]?.maxRedeemBp ?? 0;
  if (pointValueMinor <= 0) throw errors.validation('This branch does not take points yet.');

  const balanceRows = await db
    .select({ balanceMinor: wallets.balanceMinor })
    .from(wallets)
    .where(and(eq(wallets.tenantId, params.tenantId), eq(wallets.customerId, params.customerId)))
    .limit(1);
  void balanceRows;

  // How much of this bill points may cover, after the code discount.
  const afterDiscount = order.subtotalMinor - order.discountMinor;
  const capMinor = Math.floor((afterDiscount * maxRedeemBp) / 10_000);
  const wantedMinor = Math.min(params.points * pointValueMinor, capMinor, order.totalMinor);
  const points = Math.floor(wantedMinor / pointValueMinor);
  if (points <= 0) return 0;

  const valueMinor = points * pointValueMinor;
  await redeemPoints(db, {
    tenantId: params.tenantId,
    customerId: params.customerId,
    points,
    kind: 'REDEEM',
    orderId: params.orderId,
    note: `Order points`,
    idempotencyKey: `points-pay:${params.orderId}`,
  });

  await withTransaction(db, async (tx) => {
    await tx
      .update(orders)
      .set({
        discountMinor: sql`${orders.discountMinor} + ${valueMinor}`,
        totalMinor: sql`${orders.totalMinor} - ${valueMinor}`,
        updatedAt: new Date(),
      })
      .where(and(eq(orders.id, params.orderId), eq(orders.tenantId, params.tenantId)));

    const existing = await tx
      .select({ id: orderDiscounts.id, appliedMinor: orderDiscounts.appliedMinor })
      .from(orderDiscounts)
      .where(and(eq(orderDiscounts.tenantId, params.tenantId), eq(orderDiscounts.orderId, params.orderId)))
      .limit(1);
    if (existing[0]) {
      await tx
        .update(orderDiscounts)
        .set({ appliedMinor: existing[0].appliedMinor + valueMinor })
        .where(eq(orderDiscounts.id, existing[0].id));
    } else {
      await tx.insert(orderDiscounts).values({
        tenantId: params.tenantId,
        branchId: order.branchId,
        orderId: params.orderId,
        kind: 'AMOUNT',
        percentBp: null,
        requestedMinor: valueMinor,
        appliedMinor: valueMinor,
        reason: 'Loyalty points',
        actorUserId: null,
        approvedByUserId: null,
      });
    }
  });

  return points;
}
