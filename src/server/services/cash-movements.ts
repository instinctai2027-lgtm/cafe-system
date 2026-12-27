import { and, asc, eq, sql } from 'drizzle-orm';
import { isSettled } from '@/server/services/settled';
import type { Database, Db } from '@/db';
import { branches, payments, shiftCashMovements, shifts } from '@/db/schema';
import type { Shift } from '@/db/schema';
import { assertBranchAccess, assertCan, can, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import type { CashMovementInput } from '@/server/validation/payments';
import { writeAuditLog } from './audit';

/**
 * Cash that moves through a shift's drawer without a sale.
 *
 * The till can see every sale, so sales are never typed in by hand. What it
 * cannot see is the cash that leaves for the market, the owner taking the takings
 * to the safe, or a float topped up mid-shift. Each of those is a row here, with
 * a reason, and the expected cash at close is derived from the rows rather than
 * from anybody's memory.
 */

export interface CashMovementView {
  readonly id: string;
  readonly kind: 'EXPENSE' | 'WITHDRAWAL' | 'DEPOSIT';
  readonly amountMinor: number;
  readonly reason: string;
  readonly createdAt: string;
}

/** What the drawer should hold right now, and how that number was built. */
export interface ShiftCashSummary {
  readonly shiftId: string;
  readonly status: 'OPEN' | 'CLOSED';
  readonly openingFloatMinor: number;
  readonly cashSalesMinor: number;
  readonly cashRefundsMinor: number;
  readonly expensesMinor: number;
  readonly withdrawalsMinor: number;
  readonly depositsMinor: number;
  readonly expectedCashMinor: number;
  readonly currency: string;
}

async function loadShift(db: Db, actor: SessionActor, shiftId: string): Promise<{ shift: Shift; tenantId: string }> {
  const rows = await db.select().from(shifts).where(eq(shifts.id, shiftId)).limit(1);
  const shift = rows[0];
  if (!shift) throw errors.notFound('Shift not found.');
  const tenantId = resolveTenantScope(actor, shift.tenantId);
  assertBranchAccess(actor, tenantId, shift.branchId);
  return { shift, tenantId };
}

export async function recordCashMovement(
  db: Database,
  params: { actor: SessionActor; shiftId: string; input: CashMovementInput },
): Promise<CashMovementView> {
  const { shift, tenantId } = await loadShift(db, params.actor, params.shiftId);

  // The cashier running the drawer may record against it; anybody else needs the
  // manager's shift permission, so a waiter cannot pull cash from a till.
  if (shift.cashierUserId === params.actor.userId) {
    assertCan(params.actor, 'shift:open', shift.branchId);
  } else {
    assertCan(params.actor, 'shift:close', shift.branchId);
  }
  if (shift.status !== 'OPEN') throw errors.conflict('That shift is already closed.');

  const inserted = await db
    .insert(shiftCashMovements)
    .values({
      tenantId,
      branchId: shift.branchId,
      shiftId: shift.id,
      kind: params.input.kind,
      amountMinor: params.input.amountMinor,
      reason: params.input.reason,
      createdByUserId: params.actor.userId,
    })
    .returning();
  const movement = inserted[0];
  if (!movement) throw errors.internal('The cash movement could not be recorded.');

  await writeAuditLog(db, {
    tenantId,
    branchId: shift.branchId,
    actorUserId: params.actor.userId,
    actorRole: params.actor.roles.map((role) => role.code).join(','),
    action: 'shift.cash_movement',
    entityType: 'shift_cash_movement',
    entityId: movement.id,
    after: {
      shiftId: shift.id,
      kind: movement.kind,
      amountMinor: movement.amountMinor,
      reason: movement.reason,
    },
  });

  return {
    id: movement.id,
    kind: movement.kind,
    amountMinor: movement.amountMinor,
    reason: movement.reason,
    createdAt: movement.createdAt.toISOString(),
  };
}

export async function listCashMovements(
  db: Db,
  params: { actor: SessionActor; shiftId: string },
): Promise<CashMovementView[]> {
  const { shift, tenantId } = await loadShift(db, params.actor, params.shiftId);
  assertCan(params.actor, 'order:read', shift.branchId);

  const rows = await db
    .select()
    .from(shiftCashMovements)
    .where(and(eq(shiftCashMovements.tenantId, tenantId), eq(shiftCashMovements.shiftId, shift.id)))
    .orderBy(asc(shiftCashMovements.createdAt));

  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    amountMinor: row.amountMinor,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
  }));
}

/**
 * The expected cash for a shift, with each part of the sum kept visible.
 *
 * Sales come from the payment rows; movements come from the cash movement rows.
 * Nothing here is typed in by a person, which is the whole point: the cashier
 * counts the drawer, the till says what should be in it, and the difference is
 * the fact the manager signs off.
 */
/**
 * Whether this person may see what the drawer should hold.
 *
 * The cashier counting the drawer must not be told the number: a count that can
 * be copied proves nothing, and the whole point of counting is that the person
 * handling the cash does not know the answer first. Managers and owners hold
 * `report:read` and see it; everyone else sees only the movements they recorded.
 */
export function canSeeDrawerTotals(actor: SessionActor, branchId: string): boolean {
  return can(actor, 'report:read', branchId);
}

/** The branch a shift belongs to, after checking the caller may touch it. */
export async function shiftBranchId(
  db: Db,
  params: { actor: SessionActor; shiftId: string },
): Promise<string> {
  const { shift } = await loadShift(db, params.actor, params.shiftId);
  return shift.branchId;
}

export async function getShiftCashSummary(
  db: Db,
  params: { actor: SessionActor; shiftId: string },
): Promise<ShiftCashSummary> {
  const { shift, tenantId } = await loadShift(db, params.actor, params.shiftId);
  assertCan(params.actor, 'order:read', shift.branchId);

  const totals = await db
    .select({
      gross: sql<number>`coalesce(sum(case when ${payments.refundOfPaymentId} is null then ${payments.amountMinor} else 0 end), 0)::int`,
      refunds: sql<number>`coalesce(sum(case when ${payments.refundOfPaymentId} is not null then ${payments.amountMinor} else 0 end), 0)::int`,
    })
    .from(payments)
    .where(
      and(
        eq(payments.tenantId, tenantId),
        eq(payments.shiftId, shift.id),
        eq(payments.method, 'CASH'),
        isSettled(),
      ),
    );

  const movementRows = await db
    .select({
      kind: shiftCashMovements.kind,
      total: sql<number>`coalesce(sum(${shiftCashMovements.amountMinor}), 0)::int`,
    })
    .from(shiftCashMovements)
    .where(and(eq(shiftCashMovements.tenantId, tenantId), eq(shiftCashMovements.shiftId, shift.id)))
    .groupBy(shiftCashMovements.kind);

  const byKind = { EXPENSE: 0, WITHDRAWAL: 0, DEPOSIT: 0 } as Record<string, number>;
  for (const row of movementRows) byKind[row.kind] = row.total;

  const branchRows = await db
    .select({ currency: branches.currency })
    .from(branches)
    .where(and(eq(branches.id, shift.branchId), eq(branches.tenantId, tenantId)))
    .limit(1);

  const cashSalesMinor = totals[0]?.gross ?? 0;
  const cashRefundsMinor = totals[0]?.refunds ?? 0;
  const expensesMinor = byKind.EXPENSE ?? 0;
  const withdrawalsMinor = byKind.WITHDRAWAL ?? 0;
  const depositsMinor = byKind.DEPOSIT ?? 0;

  return {
    shiftId: shift.id,
    status: shift.status,
    openingFloatMinor: shift.openingFloatMinor,
    cashSalesMinor,
    cashRefundsMinor,
    expensesMinor,
    withdrawalsMinor,
    depositsMinor,
    expectedCashMinor:
      shift.openingFloatMinor +
      cashSalesMinor -
      cashRefundsMinor +
      depositsMinor -
      expensesMinor -
      withdrawalsMinor,
    currency: branchRows[0]?.currency ?? 'EGP',
  };
}
