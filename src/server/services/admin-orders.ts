import { and, desc, eq, gte, ilike, lte, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '@/db';
import { customers, orders, payments } from '@/db/schema';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';

/**
 * The orders register, for the people running the branch rather than the till.
 *
 * The till reads the orders it is working on; this reads the day. It answers the
 * questions a manager actually asks - what was sold, what was cancelled, what was
 * paid and with what - over a date range, and it never guesses: the paid amount is
 * the sum of the payment rows, and a cancelled order keeps its row so the day adds
 * up to the same total tomorrow.
 */
export interface AdminOrderRow {
  readonly id: string;
  readonly orderNumber: number;
  readonly status: string;
  readonly source: string;
  readonly serviceType: string;
  readonly totalMinor: number;
  /** The bill broken down; the detail carries it, the list does not need it. */
  readonly subtotalMinor?: number;
  readonly discountMinor?: number;
  readonly taxMinor?: number;
  readonly serviceChargeMinor?: number;
  readonly editCount?: number;
  readonly paidMinor: number;
  readonly refundedMinor: number;
  readonly customerName: string | null;
  readonly customerPhone: string | null;
  readonly itemCount: number;
  readonly createdAt: string;
}

export interface AdminOrderFilters {
  readonly branchId: string;
  readonly from?: string;
  readonly to?: string;
  readonly status?: string;
  readonly search?: string;
  readonly limit?: number;
}

export async function listAdminOrders(
  db: Db,
  params: { actor: SessionActor; filters: AdminOrderFilters },
): Promise<{ rows: AdminOrderRow[]; totals: { orders: number; grossMinor: number; paidMinor: number; refundedMinor: number } }> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.filters.branchId);
  assertCan(params.actor, 'order:read', params.filters.branchId);

  const conditions: SQL[] = [eq(orders.tenantId, tenantId), eq(orders.branchId, params.filters.branchId)];
  if (params.filters.from) conditions.push(gte(orders.createdAt, new Date(params.filters.from)));
  if (params.filters.to) conditions.push(lte(orders.createdAt, new Date(params.filters.to)));
  if (params.filters.status) conditions.push(eq(orders.status, params.filters.status as never));
  const search = params.filters.search?.trim();
  if (search) {
    const asNumber = Number.parseInt(search, 10);
    const like = `%${search}%`;
    const searchConditions: SQL[] = [ilike(customers.name, like), ilike(customers.phone, like)];
    if (Number.isFinite(asNumber)) searchConditions.push(eq(orders.orderNumber, asNumber));
    conditions.push(or(...searchConditions) as SQL);
  }

  const rows = await db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      status: orders.status,
      source: orders.source,
      serviceType: orders.serviceType,
      totalMinor: orders.totalMinor,
      createdAt: orders.createdAt,
      customerName: customers.name,
      customerPhone: customers.phone,
      paid: sql<number>`coalesce((
        select sum(p.amount_minor) from payments p
         where p.order_id = ${orders.id} and p.status in ('COMPLETED', 'REFUNDED') and p.refund_of_payment_id is null
      ), 0)::int`,
      refunded: sql<number>`coalesce((
        select sum(p.amount_minor) from payments p
         where p.order_id = ${orders.id} and p.status in ('COMPLETED', 'REFUNDED') and p.refund_of_payment_id is not null
      ), 0)::int`,
      itemCount: sql<number>`coalesce((
        select sum(oi.quantity)::int from order_items oi where oi.order_id = ${orders.id}
      ), 0)`,
    })
    .from(orders)
    .leftJoin(customers, eq(customers.id, orders.customerId))
    .where(and(...conditions))
    .orderBy(desc(orders.createdAt))
    .limit(Math.min(params.filters.limit ?? 100, 200));

  const mapped: AdminOrderRow[] = rows.map((row) => ({
    id: row.id,
    orderNumber: row.orderNumber,
    status: row.status,
    source: row.source,
    serviceType: row.serviceType,
    totalMinor: row.totalMinor,
    paidMinor: row.paid,
    refundedMinor: row.refunded,
    customerName: row.customerName ?? null,
    customerPhone: row.customerPhone ?? null,
    itemCount: row.itemCount,
    createdAt: row.createdAt.toISOString(),
  }));

  // A cancelled order is not sales: it stays in the list so the day is explainable,
  // but it never counts towards what the branch sold.
  const counted = mapped.filter((row) => row.status !== 'CANCELLED' && row.status !== 'VOID');
  return {
    rows: mapped,
    totals: {
      orders: counted.length,
      grossMinor: counted.reduce((sum, row) => sum + row.totalMinor, 0),
      paidMinor: mapped.reduce((sum, row) => sum + row.paidMinor, 0),
      refundedMinor: mapped.reduce((sum, row) => sum + row.refundedMinor, 0),
    },
  };
}

/** Everything one order did, for the detail panel. */
export async function getAdminOrderDetail(
  db: Db,
  params: { actor: SessionActor; orderId: string },
): Promise<{
  order: AdminOrderRow;
  items: {
    name: string;
    quantity: number;
    unitPriceMinor: number;
    lineTotalMinor: number;
    status: string;
    modifiers: { name: string; priceDeltaMinor: number }[];
  }[];
  paymentRows: { method: string; amountMinor: number; status: string; createdAt: string; isRefund: boolean }[];
}> {
  const orderRows = await db.select().from(orders).where(eq(orders.id, params.orderId)).limit(1);
  const order = orderRows[0];
  if (!order) throw errors.notFound('Order not found.');

  const tenantId = resolveTenantScope(params.actor, order.tenantId);
  assertBranchAccess(params.actor, tenantId, order.branchId);
  assertCan(params.actor, 'order:read', order.branchId);

  const itemRows = await db.execute(sql`
    select coalesce(p.name_ar, p.name) as name, oi.quantity, oi.unit_price_minor, oi.line_total_minor,
           oi.status::text as status, oi.modifiers_snapshot
      from order_items oi
      join products p on p.id = oi.product_id
     where oi.order_id = ${order.id}
     order by oi.created_at asc
  `) as unknown as {
    rows: {
      name: string;
      quantity: number;
      unit_price_minor: number;
      line_total_minor: number;
      status: string;
      modifiers_snapshot: { name: string; priceDeltaMinor: number }[] | null;
    }[];
  };

  const paymentRows = await db
    .select({
      method: payments.method,
      amountMinor: payments.amountMinor,
      status: payments.status,
      createdAt: payments.createdAt,
      refundOfPaymentId: payments.refundOfPaymentId,
    })
    .from(payments)
    .where(eq(payments.orderId, order.id))
    .orderBy(desc(payments.createdAt));

  return {
    order: {
      id: order.id,
      orderNumber: order.orderNumber,
      status: order.status,
      source: order.source,
      serviceType: order.serviceType,
      totalMinor: order.totalMinor,
      subtotalMinor: order.subtotalMinor,
      discountMinor: order.discountMinor,
      taxMinor: order.taxMinor,
      serviceChargeMinor: order.serviceChargeMinor,
      editCount: order.editCount,
      paidMinor: paymentRows.filter((r) => !r.refundOfPaymentId && (r.status === 'COMPLETED' || r.status === 'REFUNDED')).reduce((s, r) => s + r.amountMinor, 0),
      refundedMinor: paymentRows.filter((r) => r.refundOfPaymentId && r.status === 'COMPLETED').reduce((s, r) => s + r.amountMinor, 0),
      customerName: order.customerName ?? null,
      customerPhone: null,
      itemCount: itemRows.rows.reduce((s, r) => s + r.quantity, 0),
      createdAt: order.createdAt.toISOString(),
    },
    items: itemRows.rows.map((row) => ({
      name: row.name,
      quantity: row.quantity,
      unitPriceMinor: row.unit_price_minor,
      modifiers: (row.modifiers_snapshot ?? []).map((modifier) => ({
        name: modifier.name,
        priceDeltaMinor: modifier.priceDeltaMinor,
      })),
      lineTotalMinor: row.line_total_minor,
      status: row.status,
    })),
    paymentRows: paymentRows.map((row) => ({
      method: row.method,
      amountMinor: row.amountMinor,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      isRefund: Boolean(row.refundOfPaymentId),
    })),
  };
}
