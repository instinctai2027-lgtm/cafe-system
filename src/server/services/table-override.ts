import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Database, Db } from '@/db';
import { diningTables, orders, payments } from '@/db/schema';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import { writeAuditLog } from './audit';
import { verifyManagerPin } from './manager-approval';
import { transitionOrder } from './transition-order';
import type { RequestMeta } from './create-order';

/**
 * Freeing a table by hand.
 *
 * The table status is a state the system maintains: an order occupying a table
 * frees it when it is fully paid, cancelled or voided. That leaves one gap a
 * shop actually hits - a table stuck busy with nothing the staff can do from
 * the floor. This is the manual override, and it is deliberately narrow:
 *
 * - it never touches a bill quietly. If an open order still owes money, the
 *   caller has to send a manager PIN, and the order is cancelled through the
 *   normal state machine (which writes its own audit entry) rather than being
 *   detached from its table and left to rot;
 * - a fully paid order that is somehow still open is left exactly as it is: the
 *   money is real, the table only needed freeing;
 * - every path writes `table.freed_manually` with the actor, the table and what
 *   was open on it.
 */

/** Statuses that mean the table still has a live bill on it. */
const OPEN_ORDER_STATUSES = ['SUBMITTED', 'IN_PREP', 'READY', 'SERVED'] as const;

export interface OpenOrderSummary {
  readonly id: string;
  readonly orderNumber: number;
  readonly status: string;
  readonly totalMinor: number;
  readonly paidMinor: number;
  readonly dueMinor: number;
}

export interface TableReleaseView {
  readonly tableId: string;
  readonly tableNumber: string;
  readonly status: string;
  readonly freed: boolean;
  /** Orders cancelled by this override, because they still owed money. */
  readonly cancelledOrders: number[];
  /** Orders left untouched (no balance due) while the table was freed. */
  readonly keptOrders: number[];
}

export interface FreeTableInput {
  readonly managerPin?: string;
  readonly note?: string;
}

async function loadTable(db: Db, tableId: string) {
  const rows = await db.select().from(diningTables).where(eq(diningTables.id, tableId)).limit(1);
  const table = rows[0];
  if (!table) throw errors.notFound('Table not found.');
  return table;
}

export async function listOpenOrdersOnTable(db: Db, params: { tenantId: string; tableId: string }): Promise<OpenOrderSummary[]> {
  const rows = await db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      status: orders.status,
      totalMinor: orders.totalMinor,
      paidMinor: sql<number>`coalesce(sum(case when ${payments.status} = 'COMPLETED' then ${payments.amountMinor} else 0 end), 0)::int`,
    })
    .from(orders)
    .leftJoin(payments, eq(payments.orderId, orders.id))
    .where(
      and(
        eq(orders.tenantId, params.tenantId),
        eq(orders.tableId, params.tableId),
        inArray(orders.status, [...OPEN_ORDER_STATUSES]),
      ),
    )
    .groupBy(orders.id, orders.orderNumber, orders.status, orders.totalMinor)
    .orderBy(orders.orderNumber);

  return rows.map((row) => ({
    id: row.id,
    orderNumber: row.orderNumber,
    status: row.status,
    totalMinor: row.totalMinor,
    paidMinor: row.paidMinor,
    dueMinor: row.totalMinor - row.paidMinor,
  }));
}

/** Resolves the table, the caller's access to its branch, and what is open on it. */
export async function inspectTable(
  db: Db,
  params: { actor: SessionActor; tableId: string },
): Promise<{ table: { id: string; tableNumber: string; status: string; branchId: string; tenantId: string }; openOrders: OpenOrderSummary[] }> {
  const table = await loadTable(db, params.tableId);
  const tenantId = resolveTenantScope(params.actor, table.tenantId);
  assertBranchAccess(params.actor, tenantId, table.branchId);
  assertCan(params.actor, 'order:create', table.branchId);
  const openOrders = await listOpenOrdersOnTable(db, { tenantId, tableId: table.id });
  return {
    table: { id: table.id, tableNumber: table.tableNumber, status: table.status, branchId: table.branchId, tenantId },
    openOrders,
  };
}

export async function freeTableManually(
  db: Database,
  params: { actor: SessionActor; tableId: string; input: FreeTableInput; meta?: RequestMeta },
): Promise<TableReleaseView> {
  const { table, openOrders } = await inspectTable(db, { actor: params.actor, tableId: params.tableId });
  const owing = openOrders.filter((order) => order.dueMinor > 0);
  const settled = openOrders.filter((order) => order.dueMinor <= 0);

  if (owing.length > 0) {
    if (!params.input.managerPin) {
      const first = owing[0]!;
      throw errors.managerApprovalRequired(
        `Table ${table.tableNumber} still has order #${first.orderNumber} open with ${first.dueMinor} unpaid. ` +
          'Freeing the table cancels that order, and the money already taken stays recorded as unpaid. ' +
          'A manager PIN confirms it.',
        [
          { field: 'orderNumber', message: String(first.orderNumber) },
          { field: 'dueMinor', message: String(first.dueMinor) },
          { field: 'totalMinor', message: String(first.totalMinor) },
          { field: 'paidMinor', message: String(first.paidMinor) },
        ],
      );
    }
    await verifyManagerPin(db, { tenantId: table.tenantId, branchId: table.branchId, pin: params.input.managerPin });
  }

  const cancelledOrders: number[] = [];
  for (const order of owing) {
    await transitionOrder(db, {
      actor: params.actor,
      orderId: order.id,
      input: {
        to: 'CANCELLED',
        reason: params.input.note?.trim() || 'Table freed manually from the floor',
        managerPin: params.input.managerPin,
      },
      meta: params.meta,
    });
    cancelledOrders.push(order.orderNumber);
  }

  const now = new Date();
  const updated = await db
    .update(diningTables)
    .set({ status: 'AVAILABLE', updatedAt: now })
    .where(and(eq(diningTables.tenantId, table.tenantId), eq(diningTables.id, table.id)))
    .returning({ status: diningTables.status });

  await writeAuditLog(db, {
    tenantId: table.tenantId,
    branchId: table.branchId,
    actorUserId: params.actor.userId,
    actorRole: params.actor.roles.map((role) => role.code).join(','),
    action: 'table.freed_manually',
    entityType: 'dining_table',
    entityId: table.id,
    before: { status: table.status, openOrders: openOrders.map((order) => order.orderNumber) },
    after: { status: updated[0]?.status ?? 'AVAILABLE' },
    metadata: {
      tableNumber: table.tableNumber,
      cancelledOrders,
      keptOrders: settled.map((order) => order.orderNumber),
      unpaidAtRelease: owing.map((order) => ({ orderNumber: order.orderNumber, dueMinor: order.dueMinor })),
      note: params.input.note ?? null,
    },
    ip: params.meta?.ip ?? null,
    userAgent: params.meta?.userAgent ?? null,
  });

  return {
    tableId: table.id,
    tableNumber: table.tableNumber,
    status: updated[0]?.status ?? 'AVAILABLE',
    freed: table.status !== 'AVAILABLE' || cancelledOrders.length > 0,
    cancelledOrders,
    keptOrders: settled.map((order) => order.orderNumber),
  };
}
