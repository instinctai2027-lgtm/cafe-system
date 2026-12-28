import { and, eq, sql } from "drizzle-orm";
import { isSettled } from "@/server/services/settled";
import type { Database, Db } from "@/db";
import { withTransaction } from "@/db";
import {
  branches,
  orders,
  payments,
  shiftCashMovements,
  shifts,
} from "@/db/schema";
import type { Shift } from "@/db/schema";
import {
  assertBranchAccess,
  assertCan,
  resolveTenantScope,
} from "@/server/auth/actor";
import type { SessionActor } from "@/server/auth/session";
import { errors } from "@/server/errors";
import type {
  CloseShiftInput,
  OpenShiftInput,
} from "@/server/validation/payments";
import { writeAuditLog } from "./audit";
import { verifyManagerPin } from "./manager-approval";
import { enqueueOutboxEvent } from "./outbox";
import { withReadRetry } from "@/db/retry";

/**
 * Cashier shifts and the Z-report.
 *
 * The expected cash figure is derived from the payments attached to the shift,
 * not from what the cashier says: opening float + completed cash - cash
 * refunds. The variance is then a fact, not an opinion, and the report is
 * frozen as JSONB at close so later corrections cannot rewrite history.
 */

export interface ZReport {
  readonly shiftId: string;
  readonly branchId: string;
  readonly cashierUserId: string;
  readonly openedAt: string;
  readonly closedAt: string;
  readonly orderCount: number;
  readonly grossSalesMinor: number;
  readonly refundsMinor: number;
  readonly netSalesMinor: number;
  readonly totalsByMethod: Record<
    "CASH" | "CARD" | "WALLET" | "EWALLET" | "INSTAPAY",
    number
  >;
  readonly openingFloatMinor: number;
  /** Cash that moved through the drawer outside a sale, so the sum adds up. */
  readonly expensesMinor: number;
  readonly withdrawalsMinor: number;
  readonly depositsMinor: number;
  readonly expectedCashMinor: number;
  readonly countedCashMinor: number;
  readonly varianceMinor: number;
  /** The closer's words for a drawer that did not match. */
  readonly varianceReason?: string;
  readonly currency: string;
}

export async function openShift(
  db: Database,
  params: { actor: SessionActor; input: OpenShiftInput },
): Promise<Shift> {
  const rows = await db
    .select()
    .from(branches)
    .where(eq(branches.id, params.input.branchId))
    .limit(1);
  const branch = rows[0];
  if (!branch) throw errors.notFound("Branch not found.");

  const tenantId = resolveTenantScope(params.actor, branch.tenantId);
  assertBranchAccess(params.actor, tenantId, branch.id);
  assertCan(params.actor, "shift:open", branch.id);

  return withTransaction(db, async (tx) => {
    const existing = await tx
      .select({ id: shifts.id })
      .from(shifts)
      .where(
        and(
          eq(shifts.tenantId, tenantId),
          eq(shifts.branchId, branch.id),
          eq(shifts.cashierUserId, params.actor.userId),
          eq(shifts.status, "OPEN"),
        ),
      )
      .limit(1);
    if (existing[0]) {
      throw errors.conflict(
        "You already have an open shift at this branch.",
        undefined,
        "لديك وردية مفتوحة بالفعل في هذا الفرع. أقفلها قبل فتح وردية جديدة.",
      );
    }

    const inserted = await tx
      .insert(shifts)
      .values({
        tenantId,
        branchId: branch.id,
        cashierUserId: params.actor.userId,
        openingFloatMinor: params.input.openingFloatMinor,
        status: "OPEN",
      })
      .returning();
    const shift = inserted[0];
    if (!shift) throw errors.internal("The shift could not be opened.");

    await writeAuditLog(tx, {
      tenantId,
      branchId: branch.id,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(","),
      action: "shift.opened",
      entityType: "shift",
      entityId: shift.id,
      after: { openingFloatMinor: shift.openingFloatMinor },
    });

    return shift;
  });
}

export async function getOpenShift(
  db: Db,
  params: { actor: SessionActor; branchId: string },
): Promise<Shift | null> {
  return withReadRetry(() => loadGetOpenShift(db, params));
}

async function loadGetOpenShift(
  db: Db,
  params: { actor: SessionActor; branchId: string },
): Promise<Shift | null> {
  const rows = await db
    .select()
    .from(shifts)
    .where(
      and(
        eq(shifts.tenantId, params.actor.tenantId ?? ""),
        eq(shifts.branchId, params.branchId),
        eq(shifts.cashierUserId, params.actor.userId),
        eq(shifts.status, "OPEN"),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function closeShift(
  db: Database,
  params: { actor: SessionActor; shiftId: string; input: CloseShiftInput },
): Promise<{ shift: Shift; zReport: ZReport }> {
  return withTransaction(db, async (tx) => {
    const rows = await tx
      .select()
      .from(shifts)
      .where(eq(shifts.id, params.shiftId))
      .for("update")
      .limit(1);
    const shift = rows[0];
    if (!shift) throw errors.notFound("Shift not found.");

    const tenantId = resolveTenantScope(params.actor, shift.tenantId);
    assertBranchAccess(params.actor, tenantId, shift.branchId);
    assertCan(params.actor, "shift:close", shift.branchId);
    if (shift.status !== "OPEN") {
      throw errors.conflict(
        "That shift is already closed.",
        undefined,
        "هذه الوردية مقفولة بالفعل.",
      );
    }

    const branchRows = await tx
      .select({ currency: branches.currency })
      .from(branches)
      .where(
        and(eq(branches.id, shift.branchId), eq(branches.tenantId, tenantId)),
      )
      .limit(1);
    const currency = branchRows[0]?.currency ?? "EGP";

    const totals = await tx
      .select({
        method: payments.method,
        gross: sql<number>`coalesce(sum(case when ${payments.refundOfPaymentId} is null then ${payments.amountMinor} else 0 end), 0)::int`,
        refunds: sql<number>`coalesce(sum(case when ${payments.refundOfPaymentId} is not null then ${payments.amountMinor} else 0 end), 0)::int`,
      })
      .from(payments)
      .where(
        and(
          eq(payments.tenantId, tenantId),
          eq(payments.shiftId, shift.id),
          isSettled(),
        ),
      )
      .groupBy(payments.method);

    const totalsByMethod: Record<
      "CASH" | "CARD" | "WALLET" | "EWALLET" | "INSTAPAY",
      number
    > = {
      CASH: 0,
      CARD: 0,
      WALLET: 0,
      EWALLET: 0,
      INSTAPAY: 0,
    };
    let grossSalesMinor = 0;
    let refundsMinor = 0;
    for (const row of totals) {
      totalsByMethod[row.method] = row.gross - row.refunds;
      grossSalesMinor += row.gross;
      refundsMinor += row.refunds;
    }

    const orderCountRows = await tx
      .select({ count: sql<number>`count(distinct ${payments.orderId})::int` })
      .from(payments)
      .where(
        and(
          eq(payments.tenantId, tenantId),
          eq(payments.shiftId, shift.id),
          isSettled(),
        ),
      );

    const movementRows = await tx
      .select({
        kind: shiftCashMovements.kind,
        total: sql<number>`coalesce(sum(${shiftCashMovements.amountMinor}), 0)::int`,
      })
      .from(shiftCashMovements)
      .where(
        and(
          eq(shiftCashMovements.tenantId, tenantId),
          eq(shiftCashMovements.shiftId, shift.id),
        ),
      )
      .groupBy(shiftCashMovements.kind);
    const movements: Record<string, number> = {
      EXPENSE: 0,
      WITHDRAWAL: 0,
      DEPOSIT: 0,
    };
    for (const row of movementRows) movements[row.kind] = row.total;

    const expensesMinor = movements.EXPENSE ?? 0;
    const withdrawalsMinor = movements.WITHDRAWAL ?? 0;
    const depositsMinor = movements.DEPOSIT ?? 0;

    // Sales in the drawer, plus cash paid in, minus cash paid out.
    const expectedCashMinor =
      shift.openingFloatMinor +
      totalsByMethod.CASH +
      depositsMinor -
      expensesMinor -
      withdrawalsMinor;
    const varianceMinor = params.input.countedCashMinor - expectedCashMinor;

    // A drawer that does not match the till is a manager's decision, not the
    // cashier's: a difference has to be signed off with a manager PIN, and the
    // approval is recorded on the shift. A drawer that balances needs nobody.
    let approvedByUserId: string | null = null;
    const varianceReason = params.input.varianceReason?.trim() ?? "";
    if (varianceMinor !== 0) {
      if (!varianceReason) {
        throw errors.validation(
          "The drawer does not match. Say why before closing.",
          [
            {
              field: "varianceReason",
              message: "Required when the drawer does not match",
            },
          ],
        );
      }
      if (!params.input.managerPin) {
        throw errors.managerApprovalRequired(
          "The counted cash does not match the till. A manager PIN is needed to close it.",
        );
      }
      const approval = await verifyManagerPin(tx, {
        tenantId,
        branchId: shift.branchId,
        pin: params.input.managerPin,
      });
      approvedByUserId = approval.managerUserId;
    }

    const closedAt = new Date();

    const zReport: ZReport = {
      shiftId: shift.id,
      branchId: shift.branchId,
      cashierUserId: shift.cashierUserId,
      openedAt: shift.openedAt.toISOString(),
      closedAt: closedAt.toISOString(),
      orderCount: orderCountRows[0]?.count ?? 0,
      grossSalesMinor,
      refundsMinor,
      netSalesMinor: grossSalesMinor - refundsMinor,
      totalsByMethod,
      openingFloatMinor: shift.openingFloatMinor,
      expensesMinor,
      withdrawalsMinor,
      depositsMinor,
      expectedCashMinor,
      countedCashMinor: params.input.countedCashMinor,
      varianceMinor,
      currency,
      ...(varianceReason ? { varianceReason } : {}),
      ...(approvedByUserId
        ? { varianceApprovedByUserId: approvedByUserId }
        : {}),
    };

    const updatedRows = await tx
      .update(shifts)
      .set({
        status: "CLOSED",
        closedAt,
        closedByUserId: params.actor.userId,
        countedCashMinor: params.input.countedCashMinor,
        expectedCashMinor,
        varianceMinor,
        varianceReason: varianceReason || null,
        zReport,
      })
      .where(and(eq(shifts.id, shift.id), eq(shifts.tenantId, tenantId)))
      .returning();
    const updated = updatedRows[0];
    if (!updated) throw errors.internal("The shift could not be closed.");

    await writeAuditLog(tx, {
      tenantId,
      branchId: shift.branchId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(","),
      action: "shift.closed",
      entityType: "shift",
      entityId: shift.id,
      after: {
        expectedCashMinor,
        countedCashMinor: params.input.countedCashMinor,
        varianceMinor,
        varianceReason: varianceReason || null,
        expensesMinor,
        withdrawalsMinor,
        depositsMinor,
        ...(approvedByUserId
          ? { varianceApprovedByUserId: approvedByUserId }
          : {}),
      },
    });

    await enqueueOutboxEvent(tx, {
      tenantId,
      branchId: shift.branchId,
      type: "shift.closed",
      payload: { ...zReport },
    });

    return { shift: updated, zReport };
  });
}

/** Orders paid in a shift, used by the shift screen. */
export async function countShiftOrders(
  db: Db,
  tenantId: string,
  shiftId: string,
): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(distinct ${orders.id})::int` })
    .from(payments)
    .innerJoin(orders, eq(orders.id, payments.orderId))
    .where(and(eq(payments.tenantId, tenantId), eq(payments.shiftId, shiftId)));
  return rows[0]?.count ?? 0;
}
