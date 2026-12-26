import { and, eq, sql } from 'drizzle-orm';

import type { Database } from '@/db';
import { branches, loyaltyAccounts, orders, payments } from '@/db/schema';
import { applyBasisPoints } from '@/lib/money';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import { applyOrderDiscount } from './discounts';
import { addPoints, redeemPoints } from './customer-ledger';

/**
 * Spending a customer's points on the order in front of the cashier.
 *
 * The branch decides what a point is worth and how much of an order points may
 * cover; the cashier decides whether to use them. The value becomes an ordinary
 * order discount - one place records what the customer did not pay - and the
 * points ledger records the spend, so both the money and the balance agree.
 */
export async function redeemOrderPoints(
  db: Database,
  params: {
    actor: SessionActor;
    orderId: string;
    /** How many points the cashier asked to spend; the server still applies the caps. */
    points?: number;
    meta?: { ip?: string | null; userAgent?: string | null };
  },
): Promise<{ appliedMinor: number; points: number; dueMinor: number }> {
  const rows = await db
    .select({
      id: orders.id,
      tenantId: orders.tenantId,
      branchId: orders.branchId,
      customerId: orders.customerId,
      totalMinor: orders.totalMinor,
      status: orders.status,
    })
    .from(orders)
    .where(eq(orders.id, params.orderId))
    .limit(1);
  const order = rows[0];
  if (!order) throw errors.notFound('Order not found.');

  const tenantId = resolveTenantScope(params.actor, order.tenantId);
  assertBranchAccess(params.actor, tenantId, order.branchId);
  // Points reduce what the customer pays, so they need the same grant as a
  // discount. A cashier without it cannot spend somebody's balance.
  assertCan(params.actor, 'order:discount', order.branchId);

  if (!order.customerId) throw errors.validation('This order has no customer, so it has no points.');
  if (order.status === 'CANCELLED') throw errors.validation('A cancelled order cannot spend points.');

  const branchRows = await db
    .select({
      pointValueMinor: branches.loyaltyPointValueMinor,
      maxRedeemBp: branches.loyaltyMaxRedeemBp,
    })
    .from(branches)
    .where(and(eq(branches.id, order.branchId), eq(branches.tenantId, tenantId)))
    .limit(1);
  const branch = branchRows[0];
  if (!branch || branch.pointValueMinor <= 0) {
    throw errors.validation('This branch has not set what a point is worth yet.');
  }

  const balanceRows = await db
    .select({ points: loyaltyAccounts.pointsBalance })
    .from(loyaltyAccounts)
    .where(
      and(eq(loyaltyAccounts.tenantId, tenantId), eq(loyaltyAccounts.customerId, order.customerId)),
    )
    .limit(1);
  const balance = balanceRows[0]?.points ?? 0;
  if (balance <= 0) throw errors.validation('This customer has no points to use.');

  const paidRows = await db
    .select({ paid: sql<number>`coalesce(sum(${payments.amountMinor}), 0)::int` })
    .from(payments)
    .where(and(eq(payments.tenantId, tenantId), eq(payments.orderId, order.id)));
  const dueMinor = order.totalMinor - (paidRows[0]?.paid ?? 0);
  if (dueMinor <= 0) throw errors.validation('This order is already paid in full.');

  const capByRule = applyBasisPoints(order.totalMinor, branch.maxRedeemBp);
  const maxValue = Math.min(capByRule, dueMinor);
  const affordable = Math.floor(maxValue / branch.pointValueMinor);
  const requested = params.points === undefined ? affordable : Math.min(params.points, affordable);
  const points = Math.min(balance, requested);
  if (points <= 0) {
    throw errors.validation('The points this customer has cannot cover any part of this order.', [
      {
        field: 'points',
        message: 'Not enough points for this order',
        requestedPoints: params.points ?? null,
        availablePoints: balance,
        maxPointsForOrder: affordable,
      },
    ]);
  }

  const appliedMinor = points * branch.pointValueMinor;

  // The ledger goes first: if it fails, no discount was written. If the discount
  // then fails, the points are handed back, so a balance is never spent for
  // nothing.
  await redeemPoints(db, {
    tenantId,
    customerId: order.customerId,
    points,
    kind: 'REDEEM',
    note: `Order #${order.id}`,
    orderId: order.id,
    actorUserId: params.actor.userId,
  });

  try {
    await applyOrderDiscount(db, {
      actor: params.actor,
      orderId: order.id,
      kind: 'AMOUNT',
      value: appliedMinor,
      reason: `Points: ${points}`,
      authorisedByPoints: true,
      meta: params.meta,
    });
  } catch (caught) {
    await addPoints(db, {
      tenantId,
      customerId: order.customerId,
      points,
      kind: 'ADJUST',
      note: 'Points returned: the discount could not be applied',
      orderId: order.id,
      actorUserId: params.actor.userId,
    });
    throw caught;
  }

  return { appliedMinor, points, dueMinor: dueMinor - appliedMinor };
}
