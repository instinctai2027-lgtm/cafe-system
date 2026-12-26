import { and, eq, gte, inArray, lt, ne, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { inventoryItems, orders, payments, shiftCashMovements, shifts } from '@/db/schema';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';

/**
 * The owner's morning page.
 *
 * One screen that answers "how did the branch do today" without opening five
 * reports: what was sold, what was collected, what came back, what left the drawer
 * as an expense, and what is waiting for somebody's attention. Every figure is a
 * sum over rows that are listed on another screen, and the two are never computed
 * differently - the link under each number opens the rows it was made of.
 */
export interface OwnerDashboard {
  readonly from: string;
  readonly salesMinor: number;
  readonly orderCount: number;
  readonly cancelledCount: number;
  readonly averageOrderMinor: number;
  readonly discountMinor: number;
  readonly collectedMinor: number;
  readonly refundedMinor: number;
  readonly byMethod: { method: string; amountMinor: number }[];
  readonly expensesMinor: number;
  readonly depositsMinor: number;
  readonly openShiftCount: number;
  readonly closedShiftCount: number;
  readonly varianceMinor: number;
  readonly lowStockCount: number;
  readonly overdueCount: number;
  readonly unpaidMinor: number;
}

export async function getOwnerDashboard(
  db: Db,
  params: { actor: SessionActor; branchId: string; days?: number },
): Promise<OwnerDashboard> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);
  assertCan(params.actor, 'report:read', params.branchId);

  // A period, not just today: the owner opens this on a Monday to read the week,
  // and the same sums answer both questions.
  const days = Math.min(Math.max(params.days ?? 1, 1), 90);
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  from.setDate(from.getDate() - (days - 1));

  const salesRows = await db
    .select({
      sales: sql<number>`coalesce(sum(${orders.totalMinor}), 0)::int`,
      count: sql<number>`count(*)::int`,
      discount: sql<number>`coalesce(sum(${orders.discountMinor}), 0)::int`,
    })
    .from(orders)
    .where(
      and(
        eq(orders.tenantId, tenantId),
        eq(orders.branchId, params.branchId),
        gte(orders.createdAt, from),
        ne(orders.status, 'CANCELLED'),
        ne(orders.status, 'VOID'),
      ),
    );

  const cancelledRows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(orders)
    .where(
      and(
        eq(orders.tenantId, tenantId),
        eq(orders.branchId, params.branchId),
        gte(orders.createdAt, from),
        inArray(orders.status, ['CANCELLED', 'VOID']),
      ),
    );

  const methodRows = await db
    .select({
      method: payments.method,
      amount: sql<number>`coalesce(sum(case when ${payments.refundOfPaymentId} is null then ${payments.amountMinor} else 0 end), 0)::int`,
      refunded: sql<number>`coalesce(sum(case when ${payments.refundOfPaymentId} is not null then ${payments.amountMinor} else 0 end), 0)::int`,
    })
    .from(payments)
    .where(
      and(
        eq(payments.tenantId, tenantId),
        eq(payments.branchId, params.branchId),
        gte(payments.createdAt, from),
        eq(payments.status, 'COMPLETED'),
      ),
    )
    .groupBy(payments.method);

  const movementRows = await db
    .select({
      kind: shiftCashMovements.kind,
      amount: sql<number>`coalesce(sum(${shiftCashMovements.amountMinor}), 0)::int`,
    })
    .from(shiftCashMovements)
    .where(
      and(
        eq(shiftCashMovements.tenantId, tenantId),
        eq(shiftCashMovements.branchId, params.branchId),
        gte(shiftCashMovements.createdAt, from),
      ),
    )
    .groupBy(shiftCashMovements.kind);

  const shiftRows = await db
    .select({
      status: shifts.status,
      count: sql<number>`count(*)::int`,
      variance: sql<number>`coalesce(sum(abs(coalesce(${shifts.varianceMinor}, 0))), 0)::int`,
    })
    .from(shifts)
    .where(and(eq(shifts.tenantId, tenantId), eq(shifts.branchId, params.branchId), gte(shifts.openedAt, from)))
    .groupBy(shifts.status);

  const stockRows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(inventoryItems)
    .where(
      and(
        eq(inventoryItems.tenantId, tenantId),
        eq(inventoryItems.branchId, params.branchId),
        eq(inventoryItems.isActive, true),
        sql`${inventoryItems.lowStockThresholdMilli} > 0 and ${inventoryItems.quantityMilli} <= ${inventoryItems.lowStockThresholdMilli}`,
      ),
    );

  const overdueCutoff = new Date(Date.now() - 15 * 60 * 1000);
  const overdueRows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(orders)
    .where(
      and(
        eq(orders.tenantId, tenantId),
        eq(orders.branchId, params.branchId),
        inArray(orders.status, ['SUBMITTED', 'IN_PREP']),
        lt(orders.createdAt, overdueCutoff),
      ),
    );

  const paidTotal = methodRows.reduce((sum, row) => sum + row.amount, 0);
  const refundedTotal = methodRows.reduce((sum, row) => sum + row.refunded, 0);
  const sales = salesRows[0] ?? { sales: 0, count: 0, discount: 0 };
  const openShift = shiftRows.find((row) => row.status === 'OPEN');
  const closedShift = shiftRows.find((row) => row.status === 'CLOSED');
  const movements = { EXPENSE: 0, WITHDRAWAL: 0, DEPOSIT: 0 } as Record<string, number>;
  for (const row of movementRows) movements[row.kind] = row.amount;

  return {
    from: from.toISOString(),
    salesMinor: sales.sales,
    orderCount: sales.count,
    cancelledCount: cancelledRows[0]?.count ?? 0,
    averageOrderMinor: sales.count > 0 ? Math.round(sales.sales / sales.count) : 0,
    discountMinor: sales.discount,
    collectedMinor: paidTotal,
    refundedMinor: refundedTotal,
    byMethod: methodRows.map((row) => ({ method: row.method, amountMinor: row.amount })),
    expensesMinor: movements.EXPENSE ?? 0,
    depositsMinor: movements.DEPOSIT ?? 0,
    openShiftCount: openShift?.count ?? 0,
    closedShiftCount: closedShift?.count ?? 0,
    varianceMinor: closedShift?.variance ?? 0,
    lowStockCount: stockRows[0]?.count ?? 0,
    overdueCount: overdueRows[0]?.count ?? 0,
    unpaidMinor: Math.max(0, sales.sales - paidTotal),
  };
}
