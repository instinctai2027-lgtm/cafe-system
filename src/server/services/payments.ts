import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { isSettled } from '@/server/services/settled';
import type { Database, Db } from '@/db';
import { withTransaction } from '@/db';
import { branches, orders, payments, shifts, walletTransactions, wallets } from '@/db/schema';
import type { Payment } from '@/db/schema';
import { newId } from '@/lib/ids';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import type { RecordPaymentInput, RefundPaymentInput } from '@/server/validation/payments';
import { writeAuditLog } from './audit';
import { releaseTableIfIdle } from './table-status';
import { verifyManagerPin } from './manager-approval';
import { loadOrderView, type OrderView } from './order-view';
import { enqueueOutboxEvent } from './outbox';

/**
 * Payments.
 *
 * Payment status is deliberately separate from preparation status: settling a
 * bill at the counter never moves the kitchen ticket forward, and a ready order
 * is not "paid" just because it left the pass. An order becomes PAID only when
 * the completed payments (minus refunds) cover the total.
 */

const PAYABLE_STATUSES = ['SUBMITTED', 'IN_PREP', 'READY', 'SERVED'] as const;

export async function recordPayment(
  db: Database,
  params: {
    actor: SessionActor;
    orderId: string;
    input: RecordPaymentInput;
    idempotencyKey: string;
    meta?: { ip?: string | null; userAgent?: string | null };
  },
): Promise<{ payment: Payment; order: OrderView; fullyPaid: boolean; changeMinor: number }> {
  return withTransaction(db, async (tx) => {
    const orderRows = await tx.select().from(orders).where(eq(orders.id, params.orderId)).for('update').limit(1);
    const order = orderRows[0];
    if (!order) throw errors.notFound('Order not found.');

    const tenantId = resolveTenantScope(params.actor, order.tenantId);
    assertBranchAccess(params.actor, tenantId, order.branchId);
    assertCan(params.actor, 'order:pay', order.branchId);

    const existing = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.tenantId, tenantId), eq(payments.idempotencyKey, params.idempotencyKey)))
      .limit(1);
    if (existing[0]) {
      const same =
        existing[0].orderId === order.id &&
        existing[0].amountMinor === params.input.amountMinor &&
        existing[0].method === params.input.method;
      if (!same) throw errors.idempotencyReuse();
      const view = await loadOrderView(tx, tenantId, order.id);
      return {
        payment: existing[0],
        order: view!,
        fullyPaid: order.status === 'PAID',
        // A retried request answers the same way: the change is the same change.
        changeMinor: Math.max(0, (params.input.receivedMinor ?? 0) - existing[0].amountMinor),
      };
    }

    const paidRow = await tx
      .select({
        paid: sql<number>`coalesce(sum(case when ${payments.refundOfPaymentId} is null then ${payments.amountMinor} else -${payments.amountMinor} end), 0)::int`,
      })
      .from(payments)
      .where(and(eq(payments.tenantId, tenantId), eq(payments.orderId, order.id), isSettled()));
    const paidMinor = paidRow[0]?.paid ?? 0;
    const remaining = order.totalMinor - paidMinor;

    /**
     * A paid bill that grew after an edit is still owed the difference.
     *
     * The sale was recognised when it was first settled, and the extra coffee is
     * collected on the same order as a second, separate payment - the original
     * payment row is never rewritten, so the day's takings show both. Anything
     * with nothing outstanding, and every other status, is refused as before.
     */
    const payable =
      (PAYABLE_STATUSES as readonly string[]).includes(order.status) ||
      (order.status === 'PAID' && remaining > 0);
    if (!payable) {
      throw errors.orderNotPayable(`An order in ${order.status} cannot take a payment.`);
    }

    /**
     * Cash handed over is counted, never assumed.
     *
     * Short of the amount is refused - a drawer that takes 80 for a 100 bill and
     * calls it settled is a shortage with a receipt. More than the amount is
     * change: it is returned to the customer, never recorded as a sale.
     */
    const receivedMinor = params.input.receivedMinor ?? null;
    if (receivedMinor !== null) {
      if (params.input.method !== 'CASH') {
        throw errors.validation('Only a cash payment has an amount handed over.', [
          { field: 'receivedMinor', message: 'Not a cash payment', method: params.input.method },
        ]);
      }
      if (receivedMinor < params.input.amountMinor) {
        throw errors.validation('That is less than the amount due.', [
          {
            field: 'receivedMinor',
            message: 'Received is short of the payment',
            dueMinor: params.input.amountMinor,
            receivedMinor,
          },
        ]);
      }
    }
    const changeMinor = receivedMinor === null ? 0 : receivedMinor - params.input.amountMinor;

    if (params.input.amountMinor > remaining) {
      throw errors.paymentExceedsBalance('That is more than the outstanding balance.', [
        {
          field: 'amountMinor',
          message: 'Payment exceeds the remaining balance',
          remainingMinor: remaining,
          attemptedMinor: params.input.amountMinor,
        },
      ]);
    }

    /**
     * Which drawer the money lands in.
     *
     * The row is locked before it is checked: a shift that closes while a payment
     * is in flight would otherwise freeze its figures first and then take the
     * money, and the cash would be missing from the Z report with nothing to show
     * for it. Locking makes the two operations take turns.
     */
    let shiftId = params.input.shiftId ?? null;
    if (shiftId) {
      const shiftRows = await tx
        .select({ id: shifts.id, status: shifts.status })
        .from(shifts)
        .where(and(eq(shifts.id, shiftId), eq(shifts.tenantId, tenantId), eq(shifts.branchId, order.branchId)))
        .for('update')
        .limit(1);
      if (!shiftRows[0] || shiftRows[0].status !== 'OPEN') {
        throw errors.conflict('That shift is not open.');
      }
    } else {
      const openShift = await tx
        .select({ id: shifts.id })
        .from(shifts)
        .where(
          and(
            eq(shifts.tenantId, tenantId),
            eq(shifts.branchId, order.branchId),
            eq(shifts.cashierUserId, params.actor.userId),
            eq(shifts.status, 'OPEN'),
          ),
        )
        .for('update')
        .limit(1);
      shiftId = openShift[0]?.id ?? null;
    }

    /**
     * Cash needs a drawer.
     *
     * A cash sale with no open shift is money the drawer never counted: it is in
     * nobody's float, it is not in the Z report, and the difference surfaces at
     * the end of the day as a variance with no explanation. Card, wallet and the
     * transfer apps settle through the bank, so they may be recorded without one -
     * and when a shift is open they are attached to it anyway.
     */
    if (params.input.method === 'CASH' && !shiftId) {
      throw errors.conflict('Open a shift before taking cash, so the drawer can be counted.', [
        { field: 'method', message: 'No open shift for this cashier' },
      ]);
    }

    // Paying from the cafe wallet is a real debit against the customer's balance,
    // not a promise to settle later: the money leaves the wallet in the same
    // transaction that records the payment, and a balance that cannot cover the
    // order stops it here with the numbers the cashier needs to explain it.
    if (params.input.method === 'WALLET') {
      if (!order.customerId) throw errors.validation('A wallet payment needs a customer on the order.');
      const walletRows = await tx
        .select({ id: wallets.id, balanceMinor: wallets.balanceMinor })
        .from(wallets)
        .where(and(eq(wallets.tenantId, tenantId), eq(wallets.customerId, order.customerId)))
        .for('update')
        .limit(1);
      const wallet = walletRows[0];
      const balance = wallet?.balanceMinor ?? 0;
      if (!wallet || balance < params.input.amountMinor) {
        throw errors.paymentExceedsBalance('The wallet balance is not enough for this order.', [
          {
            field: 'amountMinor',
            message: 'Wallet balance is too low',
            requiredMinor: params.input.amountMinor,
            availableMinor: balance,
          },
        ]);
      }
      const next = balance - params.input.amountMinor;
      await tx
        .update(wallets)
        .set({ balanceMinor: next, updatedAt: new Date() })
        .where(eq(wallets.id, wallet.id));
      await tx.insert(walletTransactions).values({
        tenantId,
        walletId: wallet.id,
        customerId: order.customerId,
        kind: 'ORDER_PAYMENT',
        amountMinor: -params.input.amountMinor,
        balanceAfterMinor: next,
        orderId: order.id,
        note: `Order #${order.orderNumber}`,
        createdByUserId: params.actor.userId,
      });
    }

    const now = new Date();
    const insertedRows = await tx
      .insert(payments)
      .values({
        tenantId,
        branchId: order.branchId,
        orderId: order.id,
        shiftId,
        method: params.input.method,
        status: 'COMPLETED',
        amountMinor: params.input.amountMinor,
        externalRef: params.input.externalRef ?? null,
        idempotencyKey: params.idempotencyKey,
        createdByUserId: params.actor.userId,
        createdAt: now,
        completedAt: now,
      })
      .returning();
    const payment = insertedRows[0];
    if (!payment) throw errors.internal('The payment could not be recorded.');

    const fullyPaid = paidMinor + payment.amountMinor >= order.totalMinor;
    if (fullyPaid) {
      // Already PAID: the supplemental payment closes the balance without moving
      // the order's status again or bumping its version for no reason.
      if (order.status !== 'PAID') {
        const updated = await tx
          .update(orders)
          .set({ status: 'PAID', version: order.version + 1, updatedAt: now })
          .where(and(eq(orders.id, order.id), eq(orders.tenantId, tenantId), eq(orders.version, order.version)))
          .returning({ id: orders.id });
        if (!updated[0]) throw errors.versionConflict();

        // A settled order ends its table's turn; see releaseTableIfIdle.
        await releaseTableIfIdle(tx, { tenantId, tableId: order.tableId, now });
      }

      await enqueueOutboxEvent(tx, {
        tenantId,
        branchId: order.branchId,
        type: 'order.paid',
        payload: {
          orderId: order.id,
          orderNumber: order.orderNumber,
          totalMinor: order.totalMinor,
          paidMinor: paidMinor + payment.amountMinor,
          currency: order.currency,
        },
      });
    }

    await writeAuditLog(tx, {
      tenantId,
      branchId: order.branchId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(','),
      action: 'payment.recorded',
      entityType: 'payment',
      entityId: payment.id,
      after: {
        orderId: order.id,
        method: payment.method,
        amountMinor: payment.amountMinor,
        shiftId,
        fullyPaid,
        receivedMinor,
        changeMinor,
      },
      ip: params.meta?.ip ?? null,
      userAgent: params.meta?.userAgent ?? null,
    });

    const view = await loadOrderView(tx, tenantId, order.id);
    if (!view) throw errors.internal('The order could not be reloaded after the payment.');
    return { payment, order: view, fullyPaid, changeMinor };
  });
}

export interface RefundablePaymentView {
  readonly id: string;
  readonly orderId: string;
  readonly orderNumber: number;
  readonly method: string;
  readonly amountMinor: number;
  readonly refundedMinor: number;
  readonly createdAt: string;
}

/**
 * Payments a manager can still refund at this branch.
 *
 * A payment that was refunded in full has already flipped to REFUNDED and drops
 * out of this list; a partial refund stays with what is left, so the screen never
 * offers money that has already gone back.
 */
export async function listRefundablePayments(
  db: Db,
  params: { actor: SessionActor; branchId: string; limit?: number },
): Promise<RefundablePaymentView[]> {
  const branchRows = await db
    .select({ tenantId: branches.tenantId })
    .from(branches)
    .where(eq(branches.id, params.branchId))
    .limit(1);
  const branch = branchRows[0];
  if (!branch) throw errors.notFound('Branch not found.');

  const tenantId = resolveTenantScope(params.actor, branch.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);
  assertCan(params.actor, 'order:refund', params.branchId);

  const rows = await db
    .select({
      id: payments.id,
      orderId: payments.orderId,
      orderNumber: orders.orderNumber,
      method: payments.method,
      amountMinor: payments.amountMinor,
      createdAt: payments.createdAt,
      refunded: sql<number>`coalesce((
        select sum(r.amount_minor) from payments r
         where r.refund_of_payment_id = ${payments.id} and r.status = 'COMPLETED'
      ), 0)::int`,
    })
    .from(payments)
    .innerJoin(orders, eq(orders.id, payments.orderId))
    .where(
      and(
        eq(payments.tenantId, tenantId),
        eq(payments.branchId, params.branchId),
        eq(payments.status, 'COMPLETED'),
        isNull(payments.refundOfPaymentId),
      ),
    )
    .orderBy(desc(payments.createdAt))
    .limit(params.limit ?? 50);

  return rows.map((row) => ({
    id: row.id,
    orderId: row.orderId,
    orderNumber: row.orderNumber,
    method: row.method,
    amountMinor: row.amountMinor,
    refundedMinor: row.refunded,
    createdAt: row.createdAt.toISOString(),
  }));
}

export async function refundPayment(
  db: Database,
  params: {
    actor: SessionActor;
    paymentId: string;
    input: RefundPaymentInput;
    idempotencyKey?: string | null;
    meta?: { ip?: string | null; userAgent?: string | null };
  },
): Promise<{ payment: Payment; refundedMinor: number }> {
  return withTransaction(db, async (tx) => {
    const paymentRows = await tx.select().from(payments).where(eq(payments.id, params.paymentId)).for('update').limit(1);
    const original = paymentRows[0];
    if (!original) throw errors.notFound('Payment not found.');

    const tenantId = resolveTenantScope(params.actor, original.tenantId);
    assertBranchAccess(params.actor, tenantId, original.branchId);
    assertCan(params.actor, 'order:refund', original.branchId);

    if (original.refundOfPaymentId) {
      throw errors.conflict('A refund cannot itself be refunded.');
    }

    // A retried request answers with the refund it already made. The original row
    // is locked above, so two identical requests cannot both get past this.
    const key = params.idempotencyKey ? `refund:${original.id}:${params.idempotencyKey}` : null;
    if (key) {
      const prior = await tx
        .select()
        .from(payments)
        .where(and(eq(payments.tenantId, tenantId), eq(payments.idempotencyKey, key)))
        .limit(1);
      if (prior[0]) {
        if (prior[0].amountMinor !== params.input.amountMinor) throw errors.idempotencyReuse();
        const total = await tx
          .select({ refunded: sql<number>`coalesce(sum(${payments.amountMinor}), 0)::int` })
          .from(payments)
          .where(and(eq(payments.tenantId, tenantId), eq(payments.refundOfPaymentId, original.id), eq(payments.status, 'COMPLETED')));
        return { payment: prior[0], refundedMinor: total[0]?.refunded ?? 0 };
      }
    }

    const refundedRow = await tx
      .select({ refunded: sql<number>`coalesce(sum(${payments.amountMinor}), 0)::int` })
      .from(payments)
      .where(
        and(
          eq(payments.tenantId, tenantId),
          eq(payments.refundOfPaymentId, original.id),
          eq(payments.status, 'COMPLETED'),
        ),
      );
    const alreadyRefunded = refundedRow[0]?.refunded ?? 0;
    const refundable = original.amountMinor - alreadyRefunded;
    if (params.input.amountMinor > refundable) {
      throw errors.conflict('That is more than the refundable amount.', [
        { field: 'amountMinor', message: 'Exceeds refundable amount', refundableMinor: refundable },
      ]);
    }

    const manager = await verifyManagerPin(tx, {
      tenantId,
      branchId: original.branchId,
      pin: params.input.managerPin,
    });

    const now = new Date();
    const shiftId = await refundShift(tx, {
      tenantId,
      branchId: original.branchId,
      originalShiftId: original.shiftId,
      actorUserId: params.actor.userId,
    });

    // Money taken from a customer's wallet goes back to that wallet.
    if (original.method === 'WALLET') {
      const orderRow = await tx
        .select({ customerId: orders.customerId, orderNumber: orders.orderNumber })
        .from(orders)
        .where(and(eq(orders.id, original.orderId), eq(orders.tenantId, tenantId)))
        .limit(1);
      const customerId = orderRow[0]?.customerId;
      const walletRows = customerId
        ? await tx
            .select({ id: wallets.id, balanceMinor: wallets.balanceMinor })
            .from(wallets)
            .where(and(eq(wallets.tenantId, tenantId), eq(wallets.customerId, customerId)))
            .for('update')
            .limit(1)
        : [];
      const wallet = walletRows[0];
      if (!customerId || !wallet) throw errors.conflict('The wallet this was paid from was not found.');
      const next = wallet.balanceMinor + params.input.amountMinor;
      await tx.update(wallets).set({ balanceMinor: next, updatedAt: now }).where(eq(wallets.id, wallet.id));
      await tx.insert(walletTransactions).values({
        tenantId,
        walletId: wallet.id,
        customerId,
        kind: 'REFUND',
        amountMinor: params.input.amountMinor,
        balanceAfterMinor: next,
        orderId: original.orderId,
        note: `Refund, order #${orderRow[0]?.orderNumber}`,
        createdByUserId: params.actor.userId,
      });
    }

    const insertedRows = await tx
      .insert(payments)
      .values({
        tenantId,
        branchId: original.branchId,
        orderId: original.orderId,
        shiftId,
        method: original.method,
        status: 'COMPLETED',
        amountMinor: params.input.amountMinor,
        idempotencyKey: key ?? `refund:${original.id}:${newId()}`,
        refundOfPaymentId: original.id,
        createdByUserId: params.actor.userId,
        createdAt: now,
        completedAt: now,
      })
      .returning();
    const refund = insertedRows[0];
    if (!refund) throw errors.internal('The refund could not be recorded.');

    const refundedTotal = alreadyRefunded + refund.amountMinor;
    if (refundedTotal >= original.amountMinor) {
      await tx.update(payments).set({ status: 'REFUNDED' }).where(eq(payments.id, original.id));
    }

    await writeAuditLog(tx, {
      tenantId,
      branchId: original.branchId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(','),
      action: 'payment.refunded',
      entityType: 'payment',
      entityId: refund.id,
      before: { paymentId: original.id, amountMinor: original.amountMinor, alreadyRefunded },
      after: { refundedMinor: refund.amountMinor, refundedTotal },
      metadata: { approvedBy: manager.managerUserId, reason: params.input.reason ?? null },
      ip: params.meta?.ip ?? null,
      userAgent: params.meta?.userAgent ?? null,
    });

    await enqueueOutboxEvent(tx, {
      tenantId,
      branchId: original.branchId,
      type: 'payment.refunded',
      payload: {
        orderId: original.orderId,
        paymentId: original.id,
        refundId: refund.id,
        amountMinor: refund.amountMinor,
      },
    });

    return { payment: refund, refundedMinor: refundedTotal };
  });
}

/**
 * The drawer a refund leaves: the sale's own shift while it is still open,
 * otherwise the one open now. A closed shift's figures are already frozen.
 */
async function refundShift(
  db: Db,
  params: { tenantId: string; branchId: string; originalShiftId: string | null; actorUserId: string },
): Promise<string | null> {
  const open = await db
    .select({ id: shifts.id, cashierUserId: shifts.cashierUserId })
    .from(shifts)
    .where(and(eq(shifts.tenantId, params.tenantId), eq(shifts.branchId, params.branchId), eq(shifts.status, 'OPEN')))
    .for('update');
  const chosen =
    open.find((shift) => shift.id === params.originalShiftId) ??
    open.find((shift) => shift.cashierUserId === params.actorUserId) ??
    (open.length === 1 ? open[0] : undefined);
  return chosen?.id ?? params.originalShiftId;
}

export async function sumCompletedPayments(db: Db, tenantId: string, orderId: string): Promise<number> {
  const rows = await db
    .select({
      paid: sql<number>`coalesce(sum(case when ${payments.refundOfPaymentId} is null then ${payments.amountMinor} else -${payments.amountMinor} end), 0)::int`,
    })
    .from(payments)
    .where(and(eq(payments.tenantId, tenantId), eq(payments.orderId, orderId), isSettled()));
  return rows[0]?.paid ?? 0;
}

/**
 * Gives back the difference when an order is edited down after it was paid.
 *
 * Money leaving the drawer is an authorised action here, not a courtesy: the
 * caller must present a manager PIN for this branch, exactly like a refund at the
 * till, and the approval is what the audit entry records. The amount is the one
 * the server computed from the new bill, so the approval cannot be stretched to
 * cover more than the edit actually gives back.
 *
 * The refund is attached to the payments that actually took the money, newest
 * first, so the shift report shows the money going back out and the drawer's
 * expected cash drops by it. A wallet payment is credited back to the wallet
 * rather than paid out in cash.
 *
 * A drawer that cannot cover the refund is not a reason to refuse the edit: the
 * refund row is the record either way, and the shortage shows up as a drawer
 * variance when the shift closes.
 */
export async function refundOrderDifference(
  db: Db,
  params: {
    tenantId: string;
    branchId: string;
    orderId: string;
    amountMinor: number;
    actorUserId: string | null;
    /** Unique per edit, so a retried edit cannot refund twice. */
    idempotencyBase: string;
    /** Approval for the money going back; verified before a single row is written. */
    managerPin: string;
    reason?: string | null;
  },
): Promise<{ refundedMinor: number; approvedByManagerUserId: string }> {
  if (params.amountMinor <= 0) return { refundedMinor: 0, approvedByManagerUserId: '' };

  const manager = await verifyManagerPin(db, {
    tenantId: params.tenantId,
    branchId: params.branchId,
    pin: params.managerPin,
  });

  const settled = await db
    .select()
    .from(payments)
    .where(
      and(
        eq(payments.tenantId, params.tenantId),
        eq(payments.orderId, params.orderId),
        isNull(payments.refundOfPaymentId),
        eq(payments.status, 'COMPLETED'),
      ),
    )
    .orderBy(desc(payments.createdAt));

  const refundedRows = await db
    .select({
      originalId: payments.refundOfPaymentId,
      refunded: sql<number>`coalesce(sum(${payments.amountMinor}), 0)::int`,
    })
    .from(payments)
    .where(
      and(
        eq(payments.tenantId, params.tenantId),
        eq(payments.orderId, params.orderId),
        eq(payments.status, 'COMPLETED'),
      ),
    )
    .groupBy(payments.refundOfPaymentId);
  const alreadyRefunded = new Map<string, number>();
  for (const row of refundedRows) {
    if (row.originalId) alreadyRefunded.set(row.originalId, row.refunded);
  }

  const shiftId = await refundShift(db, {
    tenantId: params.tenantId,
    branchId: params.branchId,
    originalShiftId: settled[0]?.shiftId ?? null,
    actorUserId: params.actorUserId ?? '',
  });

  let left = params.amountMinor;
  let sequence = 0;
  const now = new Date();

  for (const original of settled) {
    if (left <= 0) break;
    const taken = original.amountMinor - (alreadyRefunded.get(original.id) ?? 0);
    if (taken <= 0) continue;
    const amount = Math.min(taken, left);
    left -= amount;
    sequence += 1;

    if (original.method === 'WALLET') {
      const orderRow = await db
        .select({ customerId: orders.customerId, orderNumber: orders.orderNumber })
        .from(orders)
        .where(and(eq(orders.id, params.orderId), eq(orders.tenantId, params.tenantId)))
        .limit(1);
      const customerId = orderRow[0]?.customerId;
      const walletRows = customerId
        ? await db
            .select({ id: wallets.id, balanceMinor: wallets.balanceMinor })
            .from(wallets)
            .where(and(eq(wallets.tenantId, params.tenantId), eq(wallets.customerId, customerId)))
            .for('update')
            .limit(1)
        : [];
      const wallet = walletRows[0];
      if (wallet && customerId) {
        const next = wallet.balanceMinor + amount;
        await db.update(wallets).set({ balanceMinor: next, updatedAt: now }).where(eq(wallets.id, wallet.id));
        await db.insert(walletTransactions).values({
          tenantId: params.tenantId,
          walletId: wallet.id,
          customerId,
          kind: 'REFUND',
          amountMinor: amount,
          balanceAfterMinor: next,
          orderId: params.orderId,
          note: `Order #${orderRow[0]?.orderNumber ?? ''} edited`,
          createdByUserId: params.actorUserId,
        });
      }
    }

    await db.insert(payments).values({
      tenantId: params.tenantId,
      branchId: params.branchId,
      orderId: params.orderId,
      shiftId,
      method: original.method,
      status: 'COMPLETED',
      amountMinor: amount,
      idempotencyKey: `${params.idempotencyBase}:${sequence}`,
      refundOfPaymentId: original.id,
      createdByUserId: params.actorUserId,
      createdAt: now,
      completedAt: now,
    });

    const refundedTotal = (alreadyRefunded.get(original.id) ?? 0) + amount;
    if (refundedTotal >= original.amountMinor) {
      await db.update(payments).set({ status: 'REFUNDED' }).where(eq(payments.id, original.id));
    }
  }

  return { refundedMinor: params.amountMinor - left, approvedByManagerUserId: manager.managerUserId };
}
