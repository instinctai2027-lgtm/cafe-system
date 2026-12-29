import { and, eq } from 'drizzle-orm';
import { netPaidSql } from '@/server/services/settled';
import type { Database, Db } from '@/db';
import { withTransaction } from '@/db';
import { branches, discountCodeRedemptions, discountCodes, orderDiscounts, orders, payments } from '@/db/schema';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import { computeOrderTotals } from './pricing';
import { writeAuditLog } from './audit';
import { verifyManagerPin } from './manager-approval';
import { loadOrderView, type OrderView } from './order-view';

/**
 * Order discounts.
 *
 * Two rules shape this file. A discount is money, so it is computed on the
 * server from the order's own subtotal and never from a number the client sends
 * as the amount off. And a discount large enough to matter needs a manager's
 * PIN, verified against the branch, not against the person applying it.
 */

/** Above this share of the subtotal a manager PIN is required. */
export const MANAGER_APPROVAL_THRESHOLD_BP = 1000; // 10 percent

const DISCOUNTABLE_STATUSES = ['SUBMITTED', 'IN_PREP', 'READY', 'SERVED'] as const;

export interface ApplyDiscountInput {
  readonly actor?: SessionActor;
  readonly orderId: string;
  readonly kind?: 'PERCENT' | 'AMOUNT';
  /** Basis points for PERCENT (1000 = 10%), minor units for AMOUNT. */
  readonly value?: number;
  readonly reason?: string;
  readonly managerPin?: string;
  /**
   * A manager-issued discount code. When present the code decides the value,
   * so the client cannot choose it and no PIN is asked for: the manager already
   * authorised this exact discount when they created the code.
   */
  readonly code?: string;
  /**
   * The value came out of the customer's own points balance, not out of the
   * branch's pocket. It is still recorded as an order discount - one place says
   * what the customer did not pay - but it is not a cashier grant, so it does
   * not need a manager PIN however large it is.
   */
  readonly authorisedByPoints?: boolean;
  /**
   * A customer placing their own order on the website.
   *
   * There is no staff actor to check, so the checks are different: the order has
   * to belong to this customer, and only a manager-issued code can be applied -
   * a customer cannot choose a free-form value the way a cashier can.
   */
  readonly customerScope?: { readonly tenantId: string; readonly customerId: string };
  readonly meta?: { ip?: string | null; userAgent?: string | null };
}

function appliedAmount(subtotalMinor: number, kind: 'PERCENT' | 'AMOUNT', value: number): number {
  if (kind === 'PERCENT') return Math.floor((subtotalMinor * value) / 10_000);
  return value;
}

function basisPointsOf(subtotalMinor: number, amountMinor: number): number {
  if (subtotalMinor <= 0) return 0;
  return Math.floor((amountMinor * 10_000) / subtotalMinor);
}

/** The branch's tax and service rates: the only place they are configured. */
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

export async function applyOrderDiscount(db: Database, input: ApplyDiscountInput): Promise<OrderView> {
  if (!input.code) {
    if (!Number.isInteger(input.value) || (input.value ?? 0) <= 0) {
      throw errors.validation('Enter a discount greater than zero.');
    }
    if (input.kind === 'PERCENT' && (input.value ?? 0) > 10_000) {
      throw errors.validation('A discount cannot be more than 100 percent.');
    }
    if ((input.reason ?? '').trim().length < 3) {
      throw errors.validation('Give a reason for the discount.');
    }
  }

  return withTransaction(db, async (tx) => {
    const orderRows = await tx.select().from(orders).where(eq(orders.id, input.orderId)).for('update').limit(1);
    const order = orderRows[0];
    if (!order) throw errors.notFound('Order not found.');

    const tenantId = input.customerScope
      ? input.customerScope.tenantId
      : resolveTenantScope(input.actor as SessionActor, order.tenantId);
    if (input.customerScope) {
      if (order.tenantId !== input.customerScope.tenantId) throw errors.notFound('Order not found.');
      if (order.customerId !== input.customerScope.customerId) {
        throw errors.forbidden('This order belongs to another customer.');
      }
      if (!input.code) throw errors.validation('A discount needs a code.');
    } else {
      const staff = input.actor as SessionActor;
      assertBranchAccess(staff, tenantId, order.branchId);
      assertCan(staff, 'order:discount', order.branchId);
    }

    if (!DISCOUNTABLE_STATUSES.includes(order.status as (typeof DISCOUNTABLE_STATUSES)[number])) {
      throw errors.conflict('Only a sent order can take a discount.');
    }

    const paidRows = await tx
      .select({ paid: netPaidSql })
      .from(payments)
      .where(and(eq(payments.tenantId, tenantId), eq(payments.orderId, order.id)));
    const paidMinor = paidRows[0]?.paid ?? 0;

    // A code carries its own value, so the branch on how the discount is
    // authorised happens here: either a manager-issued code (no PIN, the value
    // is fixed) or a cashier-chosen value above the threshold (manager PIN).
    let kind: 'PERCENT' | 'AMOUNT' = input.kind ?? 'PERCENT';
    let value = input.value ?? 0;
    let reason = (input.reason ?? '').trim();
    let codeRow: typeof discountCodes.$inferSelect | null = null;
    let approvedByUserId: string | null = null;

    if (input.code) {
      const normalized = input.code.trim().toUpperCase();
      const locked = await tx
        .select()
        .from(discountCodes)
        .where(and(eq(discountCodes.tenantId, tenantId), eq(discountCodes.code, normalized)))
        .for('update')
        .limit(1);
      const code = locked[0];
      if (!code) throw errors.validation('That code does not exist.');
      if (code.revokedAt) throw errors.validation('That code has been cancelled.');
      if (code.expiresAt && code.expiresAt.getTime() <= Date.now()) {
        throw errors.validation('That code has expired.');
      }
      if (code.branchId && code.branchId !== order.branchId) {
        throw errors.validation('That code belongs to another branch.');
      }
      if (code.maxUses !== null && code.usedCount >= code.maxUses) {
        throw errors.validation('That code has already been used.');
      }
      kind = code.kind;
      value = code.kind === 'PERCENT' ? (code.percentBp ?? 0) : (code.amountMinor ?? 0);
      reason = code.reason;
      codeRow = code;
      approvedByUserId = code.createdByUserId ?? null;
    }

    const appliedMinor = appliedAmount(order.subtotalMinor, kind, value);
    if (appliedMinor <= 0) throw errors.validation('That discount rounds to nothing.');
    if (appliedMinor > order.subtotalMinor) {
      throw errors.validation('A discount cannot be larger than the subtotal.');
    }

    const shareBp = basisPointsOf(order.subtotalMinor, appliedMinor);
    if (!codeRow && !input.authorisedByPoints && shareBp > MANAGER_APPROVAL_THRESHOLD_BP) {
      if (!input.managerPin) {
        throw errors.managerApprovalRequired(
          'A discount this large needs a manager PIN.',
        );
      }
      const approval = await verifyManagerPin(tx, {
        tenantId,
        branchId: order.branchId,
        pin: input.managerPin,
      });
      approvedByUserId = approval.managerUserId;
    }

    // The bill is re-totalled by the one function that owns that arithmetic, so
    // tax and service follow the discount instead of sitting on the old gross.
    const rates = await branchRates(tx, tenantId, order.branchId);
    const totals = computeOrderTotals({
      subtotalMinor: order.subtotalMinor,
      discountMinor: appliedMinor,
      taxRateBp: rates.taxRateBp,
      serviceChargeBp: rates.serviceChargeBp,
    });
    const totalMinor = totals.totalMinor;
    if (paidMinor > totalMinor) {
      throw errors.conflict('This order is already paid beyond the new total. Refund first.');
    }

    await tx
      .update(orders)
      .set({
        discountMinor: totals.discountMinor,
        taxMinor: totals.taxMinor,
        serviceChargeMinor: totals.serviceChargeMinor,
        totalMinor,
        updatedAt: new Date(),
      })
      .where(and(eq(orders.id, order.id), eq(orders.tenantId, tenantId)));

    const existing = await tx
      .select({ id: orderDiscounts.id })
      .from(orderDiscounts)
      .where(and(eq(orderDiscounts.tenantId, tenantId), eq(orderDiscounts.orderId, order.id)))
      .limit(1);

    const values = {
      tenantId,
      branchId: order.branchId,
      orderId: order.id,
      kind,
      percentBp: kind === 'PERCENT' ? value : null,
      requestedMinor: value,
      appliedMinor,
      reason,
      actorUserId: input.actor?.userId ?? null,
      approvedByUserId,
    };

    if (existing[0]) {
      await tx.update(orderDiscounts).set(values).where(eq(orderDiscounts.id, existing[0].id));
    } else {
      await tx.insert(orderDiscounts).values(values);
    }

    await writeAuditLog(tx, {
      tenantId,
      branchId: order.branchId,
      actorUserId: input.actor?.userId ?? null,
      actorRole: input.actor?.roles.map((role) => role.code).join(',') ?? 'CUSTOMER',
      action: 'order.discount_applied',
      entityType: 'order',
      entityId: order.id,
      before: { discountMinor: order.discountMinor, totalMinor: order.totalMinor },
      after: { discountMinor: appliedMinor, totalMinor, kind, value },
      metadata: { reason, approvedByUserId, discountCode: codeRow ? codeRow.code : null },
      ip: input.meta?.ip ?? null,
      userAgent: input.meta?.userAgent ?? null,
    });

    if (codeRow) {
      await tx.insert(discountCodeRedemptions).values({
        tenantId,
        codeId: codeRow.id,
        orderId: order.id,
        appliedMinor,
        redeemedByUserId: input.actor?.userId ?? null,
      });
      await tx
        .update(discountCodes)
        .set({ usedCount: codeRow.usedCount + 1 })
        .where(eq(discountCodes.id, codeRow.id));
      await writeAuditLog(tx, {
        tenantId,
        branchId: order.branchId,
        actorUserId: input.actor?.userId ?? null,
        actorRole: input.actor?.roles.map((role) => role.code).join(',') ?? 'CUSTOMER',
        action: 'order.discount_code_redeemed',
        entityType: 'order',
        entityId: order.id,
        before: { discountMinor: order.discountMinor },
        after: { discountMinor: appliedMinor, code: codeRow.code, mode: codeRow.mode },
        metadata: { codeId: codeRow.id },
        ip: input.meta?.ip ?? null,
        userAgent: input.meta?.userAgent ?? null,
      });
    }

    const view = await loadOrderView(tx, tenantId, order.id);
    if (!view) throw errors.notFound('Order not found.');
    return view;
  });
}

export async function removeOrderDiscount(
  db: Database,
  params: { actor: SessionActor; orderId: string; managerPin?: string; meta?: { ip?: string | null; userAgent?: string | null } },
): Promise<OrderView> {
  return withTransaction(db, async (tx) => {
    const orderRows = await tx.select().from(orders).where(eq(orders.id, params.orderId)).for('update').limit(1);
    const order = orderRows[0];
    if (!order) throw errors.notFound('Order not found.');

    const tenantId = resolveTenantScope(params.actor, order.tenantId);
    assertBranchAccess(params.actor, tenantId, order.branchId);
    assertCan(params.actor, 'order:discount', order.branchId);

    if (order.discountMinor === 0) throw errors.conflict('This order has no discount.');

    const shareBp = basisPointsOf(order.subtotalMinor, order.discountMinor);
    let approvedByUserId: string | null = null;
    if (shareBp > MANAGER_APPROVAL_THRESHOLD_BP) {
      if (!params.managerPin) {
        throw errors.managerApprovalRequired('Removing a discount this large needs a manager PIN.');
      }
      const approval = await verifyManagerPin(tx, {
        tenantId,
        branchId: order.branchId,
        pin: params.managerPin,
      });
      approvedByUserId = approval.managerUserId;
    }

    const rates = await branchRates(tx, tenantId, order.branchId);
    const totals = computeOrderTotals({
      subtotalMinor: order.subtotalMinor,
      discountMinor: 0,
      taxRateBp: rates.taxRateBp,
      serviceChargeBp: rates.serviceChargeBp,
    });
    const totalMinor = totals.totalMinor;
    await tx
      .update(orders)
      .set({
        discountMinor: 0,
        taxMinor: totals.taxMinor,
        serviceChargeMinor: totals.serviceChargeMinor,
        totalMinor,
        updatedAt: new Date(),
      })
      .where(and(eq(orders.id, order.id), eq(orders.tenantId, tenantId)));
    await tx
      .delete(orderDiscounts)
      .where(and(eq(orderDiscounts.tenantId, tenantId), eq(orderDiscounts.orderId, order.id)));

    await writeAuditLog(tx, {
      tenantId,
      branchId: order.branchId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(','),
      action: 'order.discount_removed',
      entityType: 'order',
      entityId: order.id,
      before: { discountMinor: order.discountMinor, totalMinor: order.totalMinor },
      after: { discountMinor: 0, totalMinor },
      metadata: { approvedByUserId },
      ip: params.meta?.ip ?? null,
      userAgent: params.meta?.userAgent ?? null,
    });

    const view = await loadOrderView(tx, tenantId, order.id);
    if (!view) throw errors.notFound('Order not found.');
    return view;
  });
}
