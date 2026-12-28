import { and, eq, inArray, sql } from 'drizzle-orm';
import { isSettled } from '@/server/services/settled';
import type { Db } from '@/db';
import { orderItems, orders, payments } from '@/db/schema';
import type { ModifierSnapshot, OrderSource, OrderStatus, ServiceType, Station, OrderItemStatus } from '@/lib/orders/types';
import type { Order, OrderItem } from '@/db/schema';

/**
 * The shape the API returns for an order. Built from stored rows only: the
 * snapshots in `order_items` are what a receipt or a kitchen ticket shows, so a
 * menu change never rewrites history.
 */

export interface OrderItemView {
  readonly id: string;
  readonly productId: string;
  readonly productName: string;
  readonly productNameAr: string | null;
  readonly sku: string;
  readonly quantity: number;
  readonly unitPriceMinor: number;
  readonly modifiers: readonly ModifierSnapshot[];
  readonly modifiersTotalMinor: number;
  readonly discountMinor: number;
  readonly lineTotalMinor: number;
  readonly notes: string | null;
  readonly station: Station;
  readonly status: OrderItemStatus;
}

export interface OrderView {
  readonly id: string;
  readonly tenantId: string;
  readonly branchId: string;
  readonly orderNumber: number;
  readonly tableId: string | null;
  readonly status: OrderStatus;
  readonly source: OrderSource;
  readonly serviceType: ServiceType;
  readonly currency: string;
  readonly subtotalMinor: number;
  readonly discountMinor: number;
  readonly taxMinor: number;
  readonly serviceChargeMinor: number;
  readonly totalMinor: number;
  readonly paidMinor: number;
  /**
   * What is still owed on a bill that has already been rung up.
   *
   * An edit that adds an item to a paid bill keeps the order PAID - the sale
   * happened - and the difference sits here until the till collects it, instead
   * of the order dropping out of the day's takings while it waits.
   */
  readonly dueMinor: number;
  readonly notes: string | null;
  readonly customerName: string | null;
  readonly createdByUserId: string | null;
  readonly version: number;
  /** Set once the order has been edited at the till; the receipt marks it. */
  readonly editedAt: string | null;
  readonly editCount: number;
  readonly placedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly items: readonly OrderItemView[];
}

export function toOrderView(
  order: Order,
  items: readonly OrderItem[],
  paidMinor = 0,
): OrderView {
  return {
    id: order.id,
    tenantId: order.tenantId,
    branchId: order.branchId,
    orderNumber: order.orderNumber,
    tableId: order.tableId,
    status: order.status,
    source: order.source,
    serviceType: order.serviceType,
    currency: order.currency,
    subtotalMinor: order.subtotalMinor,
    discountMinor: order.discountMinor,
    taxMinor: order.taxMinor,
    serviceChargeMinor: order.serviceChargeMinor,
    totalMinor: order.totalMinor,
    paidMinor,
    dueMinor: Math.max(0, order.totalMinor - paidMinor),
    notes: order.notes,
    customerName: order.customerName,
    createdByUserId: order.createdByUserId,
    version: order.version,
    editedAt: order.editedAt ? order.editedAt.toISOString() : null,
    editCount: order.editCount,
    placedAt: order.placedAt ? order.placedAt.toISOString() : null,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
    items: items.map(toItemView),
  };
}

function toItemView(item: OrderItem): OrderItemView {
  return {
    id: item.id,
    productId: item.productId,
    productName: item.productNameSnapshot,
    productNameAr: item.productNameArSnapshot,
    sku: item.skuSnapshot,
    quantity: item.quantity,
    unitPriceMinor: item.unitPriceMinor,
    modifiers: item.modifiersSnapshot,
    modifiersTotalMinor: item.modifiersTotalMinor,
    discountMinor: item.discountMinor,
    lineTotalMinor: item.lineTotalMinor,
    notes: item.notes,
    station: item.station,
    status: item.status,
  };
}

/** Paid amount = completed payments minus completed refunds. */
export async function loadPaidMinor(db: Db, tenantId: string, orderIds: readonly string[]): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (orderIds.length === 0) return result;
  const rows = await db
    .select({
      orderId: payments.orderId,
      paid: sql<number>`coalesce(sum(case when ${payments.refundOfPaymentId} is null then ${payments.amountMinor} else -${payments.amountMinor} end), 0)::int`,
    })
    .from(payments)
    .where(
      and(
        eq(payments.tenantId, tenantId),
        inArray(payments.orderId, [...orderIds]),
        isSettled(),
      ),
    )
    .groupBy(payments.orderId);
  for (const row of rows) result.set(row.orderId, row.paid);
  return result;
}

export async function loadOrderView(db: Db, tenantId: string, orderId: string): Promise<OrderView | null> {
  const orderRows = await db
    .select()
    .from(orders)
    .where(and(eq(orders.tenantId, tenantId), eq(orders.id, orderId)))
    .limit(1);
  const order = orderRows[0];
  if (!order) return null;
  const items = await db
    .select()
    .from(orderItems)
    .where(and(eq(orderItems.tenantId, tenantId), eq(orderItems.orderId, orderId)))
    .orderBy(orderItems.createdAt);
  const paid = await loadPaidMinor(db, tenantId, [orderId]);
  return toOrderView(order, items, paid.get(orderId) ?? 0);
}

/** Batch load for a list page: one query for items, not one per order. */
export async function loadOrderViews(
  db: Db,
  tenantId: string,
  orderRows: readonly Order[],
): Promise<OrderView[]> {
  if (orderRows.length === 0) return [];
  const ids = orderRows.map((order) => order.id);
  const items = await db
    .select()
    .from(orderItems)
    .where(and(eq(orderItems.tenantId, tenantId), inArray(orderItems.orderId, ids)))
    .orderBy(orderItems.createdAt);
  const itemsByOrder = new Map<string, OrderItem[]>();
  for (const item of items) {
    const list = itemsByOrder.get(item.orderId) ?? [];
    list.push(item);
    itemsByOrder.set(item.orderId, list);
  }
  const paid = await loadPaidMinor(db, tenantId, ids);
  return orderRows.map((order) =>
    toOrderView(order, itemsByOrder.get(order.id) ?? [], paid.get(order.id) ?? 0),
  );
}
