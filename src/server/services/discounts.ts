import { and, eq } from 'drizzle-orm';
import type { Database } from '@/db';
import { withTransaction } from '@/db';
import { orderDiscounts, orders, payments } from '@/db/schema';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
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
  readonly actor: SessionActor;
  readonly orderId: string;
  readonly kind: 'PERCENT' | 'AMOUNT';
  /** Basis points for PERCENT (1000 = 10%), minor units for AMOUNT. */
  readonly value: number;
  readonly reason: string;
  readonly managerPin?: string;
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

export async function applyOrderDiscount(db: Database, input: ApplyDiscountInput): Promise<OrderView> {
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

    const paidRows = await tx
      .select({ amountMinor: payments.amountMinor, status: payments.status })
      .from(payments)
      .where(and(eq(payments.tenantId, tenantId), eq(payments.orderId, order.id)));
    const paidMinor = paidRows
      .filter((row) => row.status === 'COMPLETED')
      .reduce((sum, row) => sum + row.amountMinor, 0);

    const appliedMinor = appliedAmount(order.subtotalMinor, input.kind, input.value);
    if (appliedMinor <= 0) throw errors.validation('That discount rounds to nothing.');
    if (appliedMinor > order.subtotalMinor) {
      throw errors.validation('A discount cannot be larger than the subtotal.');
    }

    const shareBp = basisPointsOf(order.subtotalMinor, appliedMinor);
    let approvedByUserId: string | null = null;
    if (shareBp > MANAGER_APPROVAL_THRESHOLD_BP) {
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

    const totalMinor = order.subtotalMinor - appliedMinor + order.taxMinor + order.serviceChargeMinor;
    if (paidMinor > totalMinor) {
      throw errors.conflict('This order is already paid beyond the new total. Refund first.');
    }

    await tx
      .update(orders)
      .set({ discountMinor: appliedMinor, totalMinor, updatedAt: new Date() })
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
      kind: input.kind,
      percentBp: input.kind === 'PERCENT' ? input.value : null,
      requestedMinor: input.value,
      appliedMinor,
      reason: input.reason.trim(),
      actorUserId: input.actor.userId,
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
      actorUserId: input.actor.userId,
      actorRole: input.actor.roles.map((role) => role.code).join(','),
      action: 'order.discount_applied',
      entityType: 'order',
      entityId: order.id,
      before: { discountMinor: order.discountMinor, totalMinor: order.totalMinor },
      after: { discountMinor: appliedMinor, totalMinor, kind: input.kind, value: input.value },
      metadata: { reason: input.reason.trim(), approvedByUserId },
      ip: input.meta?.ip ?? null,
      userAgent: input.meta?.userAgent ?? null,
    });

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

    const totalMinor = order.subtotalMinor + order.taxMinor + order.serviceChargeMinor;
    await tx
      .update(orders)
      .set({ discountMinor: 0, totalMinor, updatedAt: new Date() })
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
