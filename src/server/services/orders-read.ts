import { and, asc, desc, eq, gt, inArray } from 'drizzle-orm';
import type { Db } from '@/db';
import { orders } from '@/db/schema';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import type { OrderSource, OrderStatus, Station } from '@/lib/orders/types';
import { errors } from '@/server/errors';
import { writeAuditLog } from './audit';
import { loadOrderView, loadOrderViews, type OrderView } from './order-view';
import { withReadRetry } from '@/db/retry';

/**
 * Reading orders.
 *
 * Reads are scoped the same way writes are: the tenant comes from the session,
 * the branch is checked against the user's assignments, and the query filters
 * on both. A guessed order id from another tenant returns 404, not data.
 */

export async function getOrderForActor(
  db: Db,
  params: { actor: SessionActor; orderId: string },
): Promise<OrderView> {
  const rows = await db.select().from(orders).where(eq(orders.id, params.orderId)).limit(1);
  const order = rows[0];
  if (!order) throw errors.notFound('Order not found.');

  const tenantId = resolveTenantScope(params.actor, order.tenantId);
  assertBranchAccess(params.actor, tenantId, order.branchId);
  assertCan(params.actor, 'order:read', order.branchId);

  if (params.actor.isPlatformAdmin && params.actor.tenantId !== tenantId) {
    // Cross-tenant access is allowed for the platform role, and it is recorded:
    // an administrator reading a tenant's order must leave a trace.
    await writeAuditLog(db, {
      tenantId,
      branchId: order.branchId,
      actorUserId: params.actor.userId,
      actorRole: 'SUPER_ADMIN',
      action: 'platform.cross_tenant_access',
      entityType: 'order',
      entityId: order.id,
      metadata: { via: 'order.read' },
    });
  }

  const view = await loadOrderView(db, tenantId, order.id);
  if (!view) throw errors.notFound('Order not found.');
  return view;
}

export interface ListOrdersParams {
  readonly branchId: string;
  readonly statuses?: readonly OrderStatus[];
  /** Only orders from this channel, e.g. the ones placed on the website. */
  readonly source?: OrderSource;
  readonly since?: string;
  readonly station?: readonly Station[];
  /** Only orders whose lines are all made and not yet handed over. */
  readonly readyToDeliver?: boolean;
  /**
   * Only orders that still owe money.
   *
   * A paid bill that grew after an edit keeps the status PAID and carries a
   * balance; the till has to find it to collect the difference, so the filter
   * reads the money on the order rather than the status.
   */
  readonly outstandingOnly?: boolean;
  readonly limit?: number;
}

/** Read entry point: retried on transient connection failures, never on writes. */
export async function listOrdersForActor(
  db: Db,
  params: Parameters<typeof loadOrdersForActor>[1],
): Promise<{ orders: OrderView[]; nextSince: string }> {
  return withReadRetry(() => loadOrdersForActor(db, params));
}

async function loadOrdersForActor(
  db: Db,
  params: { actor: SessionActor; query: ListOrdersParams },
): Promise<{ orders: OrderView[]; nextSince: string }> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.query.branchId);
  assertCan(params.actor, 'order:read', params.query.branchId);

  const conditions = [eq(orders.tenantId, tenantId), eq(orders.branchId, params.query.branchId)];
  if (params.query.statuses && params.query.statuses.length > 0) {
    conditions.push(inArray(orders.status, [...params.query.statuses]));
  }
  if (params.query.source) {
    conditions.push(eq(orders.source, params.query.source));
  }
  if (params.query.since) {
    const since = new Date(params.query.since);
    if (Number.isNaN(since.getTime())) {
      throw errors.validation('The `since` cursor is not a valid timestamp.', [
        { field: 'since', message: 'Invalid ISO timestamp' },
      ]);
    }
    conditions.push(gt(orders.updatedAt, since));
  }

  // A station asks for the work in front of it, newest first: on a busy day an
  // oldest-first window filled up with tickets that were long finished and a new
  // order never made the page. The other callers keep the ascending cursor they
  // page with.
  const newestFirst = (params.query.station?.length ?? 0) > 0;
  const rows = await db
    .select()
    .from(orders)
    .where(and(...conditions))
    .orderBy(newestFirst ? desc(orders.updatedAt) : asc(orders.updatedAt))
    .limit(params.query.limit ?? 50);

  const views = await loadOrderViews(db, tenantId, rows);
  const stations = params.query.station;
  // A station's list is the work it still has: an order whose items at that
  // station are all served or cancelled is finished there, and listing it would
  // put a ticket on the screen with nothing left on it.
  const filtered = stations && stations.length > 0
    ? views.filter((order) =>
        order.items.some(
          (item) =>
            stations.includes(item.station) &&
            // Only work still to do: the ticket leaves the board the moment its
            // last line on this station is ready.
            (item.status === 'PENDING' || item.status === 'IN_PREP'),
        ),
      )
    : views;

  /**
   * Work that is finished at every station and still on the pass.
   *
   * Read from the items, not from the order's status: an order paid at the till
   * keeps the money state PAID while its drinks are being made, so a status
   * filter would hide exactly the orders a waiter is waiting to carry.
   */
  const deliverable = params.query.readyToDeliver
    ? filtered.filter((order) => {
        const live = order.items.filter((item) => item.status !== 'CANCELLED');
        return (
          live.length > 0 &&
          live.every((item) => item.status === 'READY' || item.status === 'SERVED') &&
          live.some((item) => item.status === 'READY')
        );
      })
    : filtered;

  const outstanding = params.query.outstandingOnly
    ? deliverable.filter((order) => order.dueMinor > 0)
    : deliverable;

  const lastRow = newestFirst ? rows[0] : rows[rows.length - 1];
  const nextSince = lastRow ? lastRow.updatedAt.toISOString() : new Date().toISOString();
  return { orders: outstanding, nextSince };
}
