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

export interface HourlyRow {
  readonly hour: number;
  readonly orders: number;
  readonly grossMinor: number;
}

/**
 * The headline figures for the period.
 *
 * Gross is what the menu added up to before a discount was given, so it is the
 * order total plus the discount that was taken off it. Net is what stayed: the
 * order total minus what was handed back.
 */
export interface ReportSummary {
  readonly grossMinor: number;
  readonly discountMinor: number;
  /** Tax on the net after discount, straight off the orders. */
  readonly taxMinor: number;
  /** Service charge on the net after discount. */
  readonly serviceChargeMinor: number;
  readonly refundMinor: number;
  /** Sales after discount and refunds: what the period actually earned. */
  readonly netMinor: number;
  /** Money that moved through the payment rows, refunds subtracted. */
  readonly collectedMinor: number;
  readonly paidOrders: number;
  readonly averageOrderMinor: number;
  readonly itemsSold: number;
  readonly cancelledCount: number;
  /**
   * Money owed on bills that were already rung up and then edited.
   *
   * The sale is recognised in gross and net the moment the bill is paid; when
   * the guest adds something afterwards the order stays PAID and the difference
   * waits here until the till collects it into the drawer.
   */
  readonly outstandingMinor: number;
  /**
   * Orders minus what was collected minus what is still owed.
   *
   * Zero means the report, the payment ledger and the bills tell the same story.
   * A non-zero number is a defect to chase, not a rounding difference, so it is
   * printed rather than smoothed away.
   */
  readonly reconciliationMinor: number;
}

/** Cash that moved through the drawers outside a sale. */
export interface ReportCashMovements {
  readonly expensesMinor: number;
  readonly withdrawalsMinor: number;
  readonly depositsMinor: number;
}

export interface BranchReport {
  readonly days: number;
  readonly daily: DailySalesRow[];
  readonly productMix: ProductMixRow[];
  readonly paymentMix: PaymentMixRow[];
  readonly shifts: ShiftHistoryRow[];
  readonly stockUsage: StockUsageRow[];
  readonly summary: ReportSummary;
  readonly hourly: HourlyRow[];
  /** The window before this one, for the comparison line. Null when it is empty. */
  readonly previous: { orders: number; grossMinor: number; netMinor: number } | null;
  readonly cashMovements: ReportCashMovements;
  readonly totals: { orders: number; grossMinor: number; averageOrderMinor: number };
}

/**
 * Which orders belong in the period's figures.
 *
 * Every bill that was rung up and not cancelled, whatever its status and however
 * much of it has been paid. The money side is answered separately: what was
 * collected comes from the payment rows, and what is still owed is the gap
 * between the two, so a partly refunded bill cannot vanish from the sales and
 * leave a negative day behind it.
 */
const revenueOrderSql = sql`o.status not in ('CANCELLED', 'VOID')`;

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
       and ${revenueOrderSql}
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
       and ${revenueOrderSql}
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
       and p.status in ('COMPLETED', 'REFUNDED')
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
                    and p.status in ('COMPLETED', 'REFUNDED') and p.method = 'CASH'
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

  const summaryRows = (await db.execute(sql`
    select count(*)::int as orders,
           coalesce(sum(o.total_minor), 0)::int as net,
           coalesce(sum(o.discount_minor), 0)::int as discount
      from orders o
     where o.tenant_id = ${tenantId}
       and o.branch_id = ${params.branchId}
       and ${revenueOrderSql}
       and o.created_at >= now() - (${days} * interval '1 day')
  `)) as unknown as { rows: { orders: number; net: number; discount: number }[] };

  const outstandingRows = (await db.execute(sql`
    select coalesce(sum(greatest(o.total_minor - coalesce(p.paid, 0), 0)), 0)::int as outstanding
      from orders o
      left join (
        select order_id,
               sum(case when refund_of_payment_id is null then amount_minor else -amount_minor end) as paid
          from payments
         group by order_id
      ) p on p.order_id = o.id
     where o.tenant_id = ${tenantId}
       and o.branch_id = ${params.branchId}
       and ${revenueOrderSql}
       and o.created_at >= now() - (${days} * interval '1 day')
  `)) as unknown as { rows: { outstanding: number }[] };

  const itemRows = (await db.execute(sql`
    select coalesce(sum(oi.quantity), 0)::int as quantity
      from order_items oi
      join orders o on o.id = oi.order_id and o.tenant_id = oi.tenant_id
     where o.tenant_id = ${tenantId}
       and o.branch_id = ${params.branchId}
       and ${revenueOrderSql}
       and o.created_at >= now() - (${days} * interval '1 day')
  `)) as unknown as { rows: { quantity: number }[] };

  const cancelledRows = (await db.execute(sql`
    select count(*)::int as count
      from orders o
     where o.tenant_id = ${tenantId}
       and o.branch_id = ${params.branchId}
       and o.status in ('CANCELLED', 'VOID')
       and o.created_at >= now() - (${days} * interval '1 day')
  `)) as unknown as { rows: { count: number }[] };

  const refundRows = (await db.execute(sql`
    select coalesce(sum(p.amount_minor), 0)::int as amount
      from payments p
     where p.tenant_id = ${tenantId}
       and p.branch_id = ${params.branchId}
       and p.status in ('COMPLETED', 'REFUNDED')
       and p.refund_of_payment_id is not null
       and p.created_at >= now() - (${days} * interval '1 day')
  `)) as unknown as { rows: { amount: number }[] };

  const hourlyRows = (await db.execute(sql`
    select extract(hour from o.created_at)::int as hour,
           count(*)::int as orders,
           coalesce(sum(o.total_minor), 0)::int as gross
      from orders o
     where o.tenant_id = ${tenantId}
       and o.branch_id = ${params.branchId}
       and ${revenueOrderSql}
       and o.created_at >= now() - (${days} * interval '1 day')
     group by 1
     order by 1
  `)) as unknown as { rows: { hour: number; orders: number; gross: number }[] };

  const previousRows = (await db.execute(sql`
    select count(*)::int as orders, coalesce(sum(o.total_minor), 0)::int as gross
      from orders o
     where o.tenant_id = ${tenantId}
       and o.branch_id = ${params.branchId}
       and ${revenueOrderSql}
       and o.created_at >= now() - (${days} * 2 * interval '1 day')
       and o.created_at < now() - (${days} * interval '1 day')
  `)) as unknown as { rows: { orders: number; gross: number }[] };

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

  const taxRows = (await db.execute(sql`
    select coalesce(sum(o.tax_minor), 0)::int as tax,
           coalesce(sum(o.service_charge_minor), 0)::int as service
      from orders o
     where o.tenant_id = ${tenantId}
       and o.branch_id = ${params.branchId}
       and ${revenueOrderSql}
       and o.created_at >= now() - (${days} * interval '1 day')
  `)) as unknown as { rows: { tax: number; service: number }[] };

  // Collected is read from the payment rows themselves, refunds subtracted: a
  // refund is money going out, never a negative sale.
  const collectedRows = (await db.execute(sql`
    select coalesce(sum(case when p.refund_of_payment_id is null then p.amount_minor else -p.amount_minor end), 0)::int as collected
      from payments p
     where p.tenant_id = ${tenantId}
       and p.branch_id = ${params.branchId}
       and p.status in ('COMPLETED', 'REFUNDED')
       and p.created_at >= now() - (${days} * interval '1 day')
  `)) as unknown as { rows: { collected: number }[] };

  const cashMovementRows = (await db.execute(sql`
    select coalesce(sum(case when m.kind = 'EXPENSE' then m.amount_minor else 0 end), 0)::int as expenses,
           coalesce(sum(case when m.kind = 'WITHDRAWAL' then m.amount_minor else 0 end), 0)::int as withdrawals,
           coalesce(sum(case when m.kind = 'DEPOSIT' then m.amount_minor else 0 end), 0)::int as deposits
      from shift_cash_movements m
     where m.tenant_id = ${tenantId}
       and m.branch_id = ${params.branchId}
       and m.created_at >= now() - (${days} * interval '1 day')
  `)) as unknown as { rows: { expenses: number; withdrawals: number; deposits: number }[] };

  const summaryRow = summaryRows.rows[0] ?? { orders: 0, net: 0, discount: 0 };
  const taxRow = taxRows.rows[0] ?? { tax: 0, service: 0 };
  const collectedMinor = collectedRows.rows[0]?.collected ?? 0;
  const cashRow = cashMovementRows.rows[0] ?? { expenses: 0, withdrawals: 0, deposits: 0 };
  const outstandingMinor = outstandingRows.rows[0]?.outstanding ?? 0;
  const refundMinor = refundRows.rows[0]?.amount ?? 0;
  const byHour = new Map(hourlyRows.rows.map((row) => [Number(row.hour), row]));
  const previousRow = previousRows.rows[0];

  return {
    days,
    summary: {
      grossMinor: summaryRow.net + summaryRow.discount,
      discountMinor: summaryRow.discount,
      refundMinor,
      taxMinor: taxRow.tax,
      serviceChargeMinor: taxRow.service,
      netMinor: summaryRow.net - refundMinor,
      collectedMinor,
      reconciliationMinor: summaryRow.net - collectedMinor - outstandingMinor,
      paidOrders: summaryRow.orders,
      averageOrderMinor: summaryRow.orders > 0 ? Math.round(summaryRow.net / summaryRow.orders) : 0,
      itemsSold: itemRows.rows[0]?.quantity ?? 0,
      cancelledCount: cancelledRows.rows[0]?.count ?? 0,
      outstandingMinor,
    },
    cashMovements: {
      expensesMinor: cashRow.expenses,
      withdrawalsMinor: cashRow.withdrawals,
      depositsMinor: cashRow.deposits,
    },
    hourly: Array.from({ length: 24 }, (_, hour) => {
      const row = byHour.get(hour);
      return { hour, orders: row ? row.orders : 0, grossMinor: row ? row.gross : 0 };
    }),
    previous:
      previousRow && previousRow.orders > 0
        ? { orders: previousRow.orders, grossMinor: previousRow.gross, netMinor: previousRow.gross }
        : null,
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
