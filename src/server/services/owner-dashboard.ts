import { and, eq, gte, inArray, lt, ne, sql } from 'drizzle-orm';
import { isSettled } from '@/server/services/settled';
import type { Db } from '@/db';
import { diningTables, inventoryItems, orders, payments, shiftCashMovements, shifts } from '@/db/schema';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';

/**
 * The owner's morning page.
 *
 * One screen that answers "how did the branch do today" without opening five
 * reports: what was sold, what was collected, what came back, what left the drawer
 * as an expense, what is being made right now, and what is waiting for somebody's
 * attention. Every figure is a sum over rows that are listed on another screen, and
 * the two are never computed differently - the link under each number opens the
 * rows it was made of.
 */
export interface OwnerDashboard {
  readonly from: string;
  readonly salesMinor: number;
  readonly grossMinor: number;
  readonly orderCount: number;
  readonly cancelledCount: number;
  readonly itemsSold: number;
  readonly averageOrderMinor: number;
  readonly discountMinor: number;
  readonly collectedMinor: number;
  readonly refundedMinor: number;
  readonly byMethod: { method: string; amountMinor: number }[];
  readonly expensesMinor: number;
  readonly depositsMinor: number;
  readonly withdrawalsMinor: number;
  readonly openShiftCount: number;
  readonly closedShiftCount: number;
  readonly varianceMinor: number;
  readonly lowStockCount: number;
  readonly overdueCount: number;
  readonly unpaidMinor: number;
  /** Paid orders per hour of the day, summed over the period. */
  readonly hourly: { hour: number; orders: number; grossMinor: number }[];
  readonly topProducts: { productId: string; name: string; quantity: number; grossMinor: number }[];
  /** What the kitchen and the counter are holding right now. */
  readonly queue: { submitted: number; inPrep: number; ready: number };
  /** Orders still open, whatever day they were opened on. */
  readonly openBills: { count: number; amountMinor: number };
  readonly openShift: { cashierName: string; openedAt: string; expectedCashMinor: number } | null;
  readonly tables: { id: string; tableNumber: string; floor: string; status: string }[];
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
  const fromIso = from.toISOString();
  const branchId = params.branchId;

  const salesRows = await db
    .select({
      sales: sql<number>`coalesce(sum(${orders.totalMinor}), 0)::int`,
      discount: sql<number>`coalesce(sum(${orders.discountMinor}), 0)::int`,
      count: sql<number>`count(*)::int`,
    })
    .from(orders)
    .where(
      and(
        eq(orders.tenantId, tenantId),
        eq(orders.branchId, branchId),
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
        eq(orders.branchId, branchId),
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
        eq(payments.branchId, branchId),
        gte(payments.createdAt, from),
        isSettled(),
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
        eq(shiftCashMovements.branchId, branchId),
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
    .where(and(eq(shifts.tenantId, tenantId), eq(shifts.branchId, branchId), gte(shifts.openedAt, from)))
    .groupBy(shifts.status);

  const stockRows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(inventoryItems)
    .where(
      and(
        eq(inventoryItems.tenantId, tenantId),
        eq(inventoryItems.branchId, branchId),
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
        eq(orders.branchId, branchId),
        inArray(orders.status, ['SUBMITTED', 'IN_PREP']),
        lt(orders.createdAt, overdueCutoff),
      ),
    );

  // What the kitchen is holding right now: no date bound, because an order that
  // is still being made is open until somebody closes it, whatever the hour.
  const queueRows = (await db.execute(sql`
    select o.status::text as status, count(*)::int as count
      from orders o
     where o.tenant_id = ${tenantId}
       and o.branch_id = ${branchId}
       and o.status in ('SUBMITTED', 'IN_PREP', 'READY')
     group by 1
  `)) as unknown as { rows: { status: string; count: number }[] };

  const openBillRows = (await db.execute(sql`
    select count(*)::int as count, coalesce(sum(o.total_minor), 0)::int as amount
      from orders o
     where o.tenant_id = ${tenantId}
       and o.branch_id = ${branchId}
       and o.status in ('SUBMITTED', 'IN_PREP', 'READY', 'SERVED')
  `)) as unknown as { rows: { count: number; amount: number }[] };

  const hourlyRows = (await db.execute(sql`
    select extract(hour from o.created_at)::int as hour,
           count(*)::int as orders,
           coalesce(sum(o.total_minor), 0)::int as gross
      from orders o
     where o.tenant_id = ${tenantId}
       and o.branch_id = ${branchId}
       and o.status not in ('CANCELLED', 'VOID')
       and o.created_at >= ${fromIso}::timestamptz
     group by 1
     order by 1
  `)) as unknown as { rows: { hour: number; orders: number; gross: number }[] };

  const topRows = (await db.execute(sql`
    select oi.product_id as product_id,
           max(oi.product_name_snapshot) as name,
           sum(oi.quantity)::int as quantity,
           coalesce(sum(oi.line_total_minor), 0)::int as gross
      from order_items oi
      join orders o on o.id = oi.order_id and o.tenant_id = oi.tenant_id
     where o.tenant_id = ${tenantId}
       and o.branch_id = ${branchId}
       and o.status not in ('CANCELLED', 'VOID')
       and o.created_at >= ${fromIso}::timestamptz
     group by oi.product_id
     order by gross desc
     limit 5
  `)) as unknown as { rows: { product_id: string; name: string; quantity: number; gross: number }[] };

  const itemRows = (await db.execute(sql`
    select coalesce(sum(oi.quantity), 0)::int as quantity
      from order_items oi
      join orders o on o.id = oi.order_id and o.tenant_id = oi.tenant_id
     where o.tenant_id = ${tenantId}
       and o.branch_id = ${branchId}
       and o.status not in ('CANCELLED', 'VOID')
       and o.created_at >= ${fromIso}::timestamptz
  `)) as unknown as { rows: { quantity: number }[] };

  // The drawer of the shift that is open now. Same arithmetic the close uses: the
  // float, plus cash in, minus cash back, plus deposits, minus what left as an
  // expense or a withdrawal. Scoped to the shift, never to the page's period.
  const openShiftRows = (await db.execute(sql`
    select s.id,
           u.full_name as cashier_name,
           s.opened_at,
           s.opening_float_minor
           + coalesce((
               select sum(case when p.refund_of_payment_id is null then p.amount_minor else -p.amount_minor end)
                 from payments p
                where p.tenant_id = s.tenant_id and p.shift_id = s.id
                  and p.status in ('COMPLETED', 'REFUNDED') and p.method = 'CASH'
             ), 0)
           + coalesce((
               select sum(case when m.kind = 'DEPOSIT' then m.amount_minor else -m.amount_minor end)
                 from shift_cash_movements m
                where m.tenant_id = s.tenant_id and m.shift_id = s.id
             ), 0)
           as expected_cash_minor
      from shifts s
      join users u on u.id = s.cashier_user_id
     where s.tenant_id = ${tenantId}
       and s.branch_id = ${branchId}
       and s.status = 'OPEN'
     order by s.opened_at desc
     limit 1
  `)) as unknown as {
    rows: { id: string; cashier_name: string; opened_at: string; expected_cash_minor: number }[];
  };

  const tableRows = await db
    .select({
      id: diningTables.id,
      tableNumber: diningTables.tableNumber,
      floor: diningTables.floor,
      status: diningTables.status,
    })
    .from(diningTables)
    .where(
      and(
        eq(diningTables.tenantId, tenantId),
        eq(diningTables.branchId, branchId),
        eq(diningTables.isActive, true),
      ),
    )
    .orderBy(diningTables.floor, diningTables.tableNumber);

  const paidTotal = methodRows.reduce((sum, row) => sum + row.amount, 0);
  const refundedTotal = methodRows.reduce((sum, row) => sum + row.refunded, 0);
  const sales = salesRows[0] ?? { sales: 0, discount: 0, count: 0 };
  const openShift = shiftRows.find((row) => row.status === 'OPEN');
  const closedShift = shiftRows.find((row) => row.status === 'CLOSED');
  const movements = { EXPENSE: 0, WITHDRAWAL: 0, DEPOSIT: 0 } as Record<string, number>;
  for (const row of movementRows) movements[row.kind] = row.amount;

  const byHour = new Map(hourlyRows.rows.map((row) => [Number(row.hour), row]));
  const hourly = Array.from({ length: 24 }, (_, hour) => {
    const row = byHour.get(hour);
    return { hour, orders: row ? row.orders : 0, grossMinor: row ? row.gross : 0 };
  });

  const queue = { submitted: 0, inPrep: 0, ready: 0 };
  for (const row of queueRows.rows) {
    if (row.status === 'SUBMITTED') queue.submitted = row.count;
    if (row.status === 'IN_PREP') queue.inPrep = row.count;
    if (row.status === 'READY') queue.ready = row.count;
  }

  const shiftRow = openShiftRows.rows[0];

  return {
    from: from.toISOString(),
    salesMinor: sales.sales,
    grossMinor: sales.sales + sales.discount,
    orderCount: sales.count,
    cancelledCount: cancelledRows[0]?.count ?? 0,
    itemsSold: itemRows.rows[0]?.quantity ?? 0,
    averageOrderMinor: sales.count > 0 ? Math.round(sales.sales / sales.count) : 0,
    discountMinor: sales.discount,
    collectedMinor: paidTotal,
    refundedMinor: refundedTotal,
    byMethod: methodRows.map((row) => ({ method: row.method, amountMinor: row.amount })),
    expensesMinor: movements.EXPENSE ?? 0,
    depositsMinor: movements.DEPOSIT ?? 0,
    withdrawalsMinor: movements.WITHDRAWAL ?? 0,
    openShiftCount: openShift?.count ?? 0,
    closedShiftCount: closedShift?.count ?? 0,
    varianceMinor: closedShift?.variance ?? 0,
    lowStockCount: stockRows[0]?.count ?? 0,
    overdueCount: overdueRows[0]?.count ?? 0,
    unpaidMinor: Math.max(0, sales.sales - paidTotal),
    hourly,
    topProducts: topRows.rows.map((row) => ({
      productId: row.product_id,
      name: row.name,
      quantity: row.quantity,
      grossMinor: row.gross,
    })),
    queue,
    openBills: { count: openBillRows.rows[0]?.count ?? 0, amountMinor: openBillRows.rows[0]?.amount ?? 0 },
    openShift: shiftRow
      ? {
          cashierName: shiftRow.cashier_name,
          openedAt: new Date(shiftRow.opened_at).toISOString(),
          expectedCashMinor: Number(shiftRow.expected_cash_minor),
        }
      : null,
    tables: tableRows.map((row) => ({
      id: row.id,
      tableNumber: row.tableNumber,
      floor: row.floor,
      status: row.status,
    })),
  };
}
