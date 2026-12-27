import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { payments, shiftCashMovements, shifts, users } from '@/db/schema';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';

/**
 * The cash register, seen from the office.
 *
 * A closed shift keeps the figures it was closed with; an open one is computed the
 * same way its close will be, so the manager can compare the drawer to the till at
 * any moment. The movements that explain the difference are listed with the shift,
 * because a variance nobody can explain is a variance nobody can fix.
 */
export interface AdminShiftRow {
  readonly id: string;
  readonly cashierName: string;
  readonly openedAt: string;
  readonly closedAt: string | null;
  readonly status: 'OPEN' | 'CLOSED';
  readonly openingFloatMinor: number;
  readonly expectedCashMinor: number;
  readonly countedCashMinor: number | null;
  readonly varianceMinor: number | null;
  readonly varianceReason: string | null;
  readonly movements: { kind: string; amountMinor: number; reason: string; createdAt: string }[];
}

export async function listAdminShifts(
  db: Db,
  params: { actor: SessionActor; branchId: string; limit?: number },
): Promise<AdminShiftRow[]> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);
  assertCan(params.actor, 'report:read', params.branchId);

  const rows = await db
    .select({
      id: shifts.id,
      cashierName: users.fullName,
      openedAt: shifts.openedAt,
      closedAt: shifts.closedAt,
      status: shifts.status,
      openingFloatMinor: shifts.openingFloatMinor,
      storedExpected: shifts.expectedCashMinor,
      countedCashMinor: shifts.countedCashMinor,
      varianceMinor: shifts.varianceMinor,
      varianceReason: shifts.varianceReason,
      liveExpected: sql<number>`(
        ${shifts.openingFloatMinor}
        + coalesce((
            select sum(case when p.refund_of_payment_id is null then p.amount_minor else -p.amount_minor end)
              from payments p
             where p.tenant_id = ${shifts.tenantId} and p.shift_id = ${shifts.id}
               and p.status in ('COMPLETED', 'REFUNDED') and p.method = 'CASH'
          ), 0)
        + coalesce((
            select sum(case when m.kind = 'DEPOSIT' then m.amount_minor else -m.amount_minor end)
              from shift_cash_movements m
             where m.tenant_id = ${shifts.tenantId} and m.shift_id = ${shifts.id}
          ), 0)
      )::int`,
    })
    .from(shifts)
    .innerJoin(users, eq(users.id, shifts.cashierUserId))
    .where(and(eq(shifts.tenantId, tenantId), eq(shifts.branchId, params.branchId)))
    .orderBy(desc(shifts.openedAt))
    .limit(Math.min(params.limit ?? 20, 60));

  const ids = rows.map((row) => row.id);
  const movementRows = ids.length
    ? await db
        .select({
          shiftId: shiftCashMovements.shiftId,
          kind: shiftCashMovements.kind,
          amountMinor: shiftCashMovements.amountMinor,
          reason: shiftCashMovements.reason,
          createdAt: shiftCashMovements.createdAt,
        })
        .from(shiftCashMovements)
        .where(and(eq(shiftCashMovements.tenantId, tenantId), inArray(shiftCashMovements.shiftId, ids)))
        .orderBy(desc(shiftCashMovements.createdAt))
    : [];

  return rows.map((row) => ({
    id: row.id,
    cashierName: row.cashierName,
    openedAt: row.openedAt.toISOString(),
    closedAt: row.closedAt ? row.closedAt.toISOString() : null,
    status: row.status,
    openingFloatMinor: row.openingFloatMinor,
    expectedCashMinor: row.status === 'OPEN' ? row.liveExpected : (row.storedExpected ?? row.liveExpected),
    countedCashMinor: row.countedCashMinor,
    varianceMinor: row.varianceMinor,
    varianceReason: row.varianceReason,
    movements: movementRows
      .filter((movement) => movement.shiftId === row.id)
      .map((movement) => ({
        kind: movement.kind,
        amountMinor: movement.amountMinor,
        reason: movement.reason,
        createdAt: movement.createdAt.toISOString(),
      })),
  }));
}
