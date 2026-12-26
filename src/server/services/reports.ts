import { sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { withReadRetry } from '@/db/retry';

/**
 * Branch reporting.
 *
 * Everything is computed from committed rows in SQL: paid orders for sales, the
 * order-item snapshots for product mix (so a renamed or re-priced product still
 * reports what was actually sold), and the frozen shift rows for history.
 */
export interface DailySalesRow {
  readonly day: string;
  readonly orders: number;
  readonly grossMinor: number;
}

export interface ProductMixRow {
  readonly productId: string;
  readonly name: string;
  readonly quantity: number;
  readonly grossMinor: number;
}

export interface PaymentMixRow {
  readonly method: string;
  readonly amountMinor: number;
}

export interface ShiftHistoryRow {
  readonly id: string;
  readonly openedAt: string;
  readonly closedAt: string | null;
  readonly expectedCashMinor: number | null;
  readonly countedCashMinor: number | null;
  readonly varianceMinor: number | null;
}

export interface StockUsageRow {
  readonly itemId: string;
  readonly name: string;
  readonly unit: string;
  /** Thousandths of the unit consumed (positive). */
  readonly consumedMilli: number;
  readonly wastageMilli: number;
}

export interface BranchReport {
  readonly days: number;
  readonly daily: DailySalesRow[];
  readonly productMix: ProductMixRow[];
  readonly paymentMix: PaymentMixRow[];
  readonly shifts: ShiftHistoryRow[];
  readonly stockUsage: StockUsageRow[];
  readonly totals: { orders: number; grossMinor: number; averageOrderMinor: number };
}

export async function branchReport(
  db: Db,
  params: { actor: SessionActor; branchId: string; days?: number },
): Promise<BranchReport> {
  return withReadRetry(() => loadBranchReport(db, params));
}

async function loadBranchReport(
  db: Db,
  params: { actor: SessionActor; branchId: string; days?: number },
): Promise<BranchReport> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);
  assertCan(params.actor, 'report:read', params.branchId);

  const days = Math.min(Math.max(params.days ?? 14, 1), 90);

  const daily = (await db.execute(sql`
    select to_char(date_trunc('day', o.created_at), 'YYYY-MM-DD') as day,
           count(*)::int as orders,
           coalesce(sum(o.total_minor), 0)::int as gross
      from orders o
     where o.tenant_id = ${tenantId}
       and o.branch_id = ${params.branchId}
       and o.status = 'PAID'
       and o.created_at >= now() - (${days} * interval '1 day')
     group by 1
     order by 1
  `)) as unknown as { rows: { day: string; orders: number; gross: number }[] };

  const productMix = (await db.execute(sql`
    select oi.product_id as product_id,
           max(oi.product_name_snapshot) as name,
           sum(oi.quantity)::int as quantity,
           coalesce(sum(oi.line_total_minor), 0)::int as gross
      from order_items oi
      join orders o on o.id = oi.order_id and o.tenant_id = oi.tenant_id
     where o.tenant_id = ${tenantId}
       and o.branch_id = ${params.branchId}
       and o.status = 'PAID'
       and o.created_at >= now() - (${days} * interval '1 day')
     group by oi.product_id
     order by gross desc
     limit 15
  `)) as unknown as { rows: { product_id: string; name: string; quantity: number; gross: number }[] };

  const paymentMix = (await db.execute(sql`
    select p.method::text as method, coalesce(sum(p.amount_minor), 0)::int as amount
      from payments p
     where p.tenant_id = ${tenantId}
       and p.branch_id = ${params.branchId}
       and p.status = 'COMPLETED'
       and p.refund_of_payment_id is null
       and p.created_at >= now() - (${days} * interval '1 day')
     group by 1
     order by amount desc
  `)) as unknown as { rows: { method: string; amount: number }[] };

  // A closed shift keeps the figures frozen at close. An open one has no stored
  // expected cash, so it is computed here the same way the close will: the float,
  // plus cash sales and deposits, minus expenses and withdrawals. This is the
  // manager's view - the cashier counting the drawer is never shown it.
  const shifts = (await db.execute(sql`
    select s.id,
           s.opened_at,
           s.closed_at,
           s.status,
           case when s.status = 'OPEN' then
             s.opening_float_minor
             + coalesce((
                 select sum(case when p.refund_of_payment_id is null then p.amount_minor else -p.amount_minor end)
                   from payments p
                  where p.tenant_id = s.tenant_id and p.shift_id = s.id
                    and p.status = 'COMPLETED' and p.method = 'CASH'
               ), 0)
             + coalesce((
                 select sum(case when m.kind = 'DEPOSIT' then m.amount_minor else -m.amount_minor end)
                   from shift_cash_movements m
                  where m.tenant_id = s.tenant_id and m.shift_id = s.id
               ), 0)
           else s.expected_cash_minor end as expected_cash_minor,
           s.counted_cash_minor,
           s.variance_minor
      from shifts s
     where s.tenant_id = ${tenantId} and s.branch_id = ${params.branchId}
     order by s.opened_at desc
     limit 10
  `)) as unknown as {
    rows: {
      id: string;
      opened_at: string;
      closed_at: string | null;
      status: string;
      expected_cash_minor: number | null;
      counted_cash_minor: number | null;
      variance_minor: number | null;
    }[];
  };

  const ordersTotal = daily.rows.reduce((sum, row) => sum + row.orders, 0);
  const grossTotal = daily.rows.reduce((sum, row) => sum + row.gross, 0);

  const stockUsage = (await db.execute(sql`
    select i.id as item_id,
           i.name,
           i.unit::text as unit,
           coalesce(sum(case when l.reason = 'ORDER_DEDUCTION' then -l.delta_milli else 0 end), 0)::int as consumed_milli,
           coalesce(sum(case when l.reason = 'WASTAGE' then -l.delta_milli else 0 end), 0)::int as wastage_milli
    from inventory_ledger l
    join inventory_items i on i.tenant_id = l.tenant_id and i.id = l.inventory_item_id
    where l.tenant_id = ${tenantId}
      and l.branch_id = ${params.branchId}
      and l.created_at >= now() - (${days} || ' days')::interval
      and l.delta_milli < 0
    group by i.id, i.name, i.unit
    order by consumed_milli desc, wastage_milli desc
    limit 20
  `)) as unknown as {
    rows: { item_id: string; name: string; unit: string; consumed_milli: number; wastage_milli: number }[];
  };

  return {
    days,
    daily: daily.rows.map((row) => ({ day: row.day, orders: row.orders, grossMinor: row.gross })),
    productMix: productMix.rows.map((row) => ({
      productId: row.product_id,
      name: row.name,
      quantity: row.quantity,
      grossMinor: row.gross,
    })),
    paymentMix: paymentMix.rows.map((row) => ({ method: row.method, amountMinor: row.amount })),
    shifts: shifts.rows.map((row) => ({
      id: row.id,
      openedAt: new Date(row.opened_at).toISOString(),
      closedAt: row.closed_at ? new Date(row.closed_at).toISOString() : null,
      expectedCashMinor: row.expected_cash_minor,
      countedCashMinor: row.counted_cash_minor,
      varianceMinor: row.variance_minor,
    })),
    totals: {
      orders: ordersTotal,
      grossMinor: grossTotal,
      averageOrderMinor: ordersTotal > 0 ? Math.round(grossTotal / ordersTotal) : 0,
    },
    stockUsage: stockUsage.rows.map((row) => ({
      itemId: row.item_id,
      name: row.name,
      unit: row.unit,
      consumedMilli: Number(row.consumed_milli),
      wastageMilli: Number(row.wastage_milli),
    })),
  };
}
