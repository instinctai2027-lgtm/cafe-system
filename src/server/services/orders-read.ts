import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import type { Db } from '@/db';
import { orders } from '@/db/schema';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import type { OrderSource, OrderStatus } from '@/lib/orders/types';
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
  readonly station?: 'KITCHEN' | 'BAR' | 'BAKERY' | 'NONE';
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

  const rows = await db
    .select()
    .from(orders)
    .where(and(...conditions))
    .orderBy(asc(orders.updatedAt))
    .limit(params.query.limit ?? 50);

  const views = await loadOrderViews(db, tenantId, rows);
  const filtered = params.query.station
    ? views.filter((order) => order.items.some((item) => item.station === params.query.station))
    : views;

  const lastRow = rows[rows.length - 1];
  const nextSince = lastRow ? lastRow.updatedAt.toISOString() : new Date().toISOString();
  return { orders: filtered, nextSince };
}
