import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray } from "drizzle-orm";
import type { Database, Db } from "@/db";
import { diningTables, orders } from "@/db/schema";
import type { TableStatus } from "@/lib/orders/types";
import { withReadRetry } from "@/db/retry";
import {
  assertBranchAccess,
  assertCan,
  resolveTenantScope,
} from "@/server/auth/actor";
import type { SessionActor } from "@/server/auth/session";
import { errors } from "@/server/errors";
import { writeAuditLog } from "./audit";

export interface TableView {
  readonly id: string;
  readonly tableNumber: string;
  readonly floor: string;
  readonly zone: string | null;
  readonly capacity: number;
  readonly status: TableStatus;
}

export async function listTables(
  db: Db,
  params: { tenantId: string; branchId: string },
): Promise<TableView[]> {
  return withReadRetry(() => loadListTables(db, params));
}

async function loadListTables(
  db: Db,
  params: { tenantId: string; branchId: string },
): Promise<TableView[]> {
  const rows = await db
    .select({
      id: diningTables.id,
      tableNumber: diningTables.tableNumber,
      floor: diningTables.floor,
      zone: diningTables.zone,
      capacity: diningTables.capacity,
      status: diningTables.status,
    })
    .from(diningTables)
    .where(
      and(
        eq(diningTables.tenantId, params.tenantId),
        eq(diningTables.branchId, params.branchId),
        eq(diningTables.isActive, true),
      ),
    )
    .orderBy(diningTables.floor, diningTables.tableNumber);
  return rows;
}

export interface CreateTableInput {
  readonly actor: SessionActor;
  readonly branchId: string;
  readonly tableNumber: string;
  readonly floor?: string;
  readonly zone?: string | null;
  readonly capacity?: number;
}

/**
 * Adds a table to a branch.
 *
 * The table's code is minted here, on the server, and never leaves the app as a
 * guessable value: the printed QR carries it, and re-issuing it is a separate,
 * audited action.
 */
export async function createTable(
  db: Database,
  input: CreateTableInput,
): Promise<{ tableId: string }> {
  const tenantId = resolveTenantScope(input.actor, input.actor.tenantId);
  assertBranchAccess(input.actor, tenantId, input.branchId);
  assertCan(input.actor, "admin:manage", input.branchId);

  const tableNumber = input.tableNumber.trim();
  if (!tableNumber) throw errors.validation("The table needs a number.");
  const capacity = input.capacity ?? 2;
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 40) {
    throw errors.validation("Capacity must be between 1 and 40.");
  }

  return db.transaction(async (tx) => {
    const clash = await tx
      .select({ id: diningTables.id, isActive: diningTables.isActive })
      .from(diningTables)
      .where(
        and(
          eq(diningTables.tenantId, tenantId),
          eq(diningTables.branchId, input.branchId),
          eq(diningTables.tableNumber, tableNumber),
        ),
      )
      .limit(1);
    if (clash[0]?.isActive) {
      throw errors.conflict(
        "This branch already has a table with that number.",
        undefined,
        "يوجد ترابيزة بنفس الرقم في هذا الفرع بالفعل. اختر رقمًا آخر.",
      );
    }
    if (clash[0]) {
      // The number belonged to a table that was deleted while it had old orders
      // (hidden, not erased). Putting the number back means reviving that row:
      // a second row would break the unique index and split the history.
      await tx
        .update(diningTables)
        .set({
          isActive: true,
          floor: input.floor?.trim() || "Ground",
          zone: input.zone?.trim() || null,
          capacity,
          status: "AVAILABLE",
          qrToken: randomBytes(12).toString("hex"),
          qrTokenRotatedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(diningTables.id, clash[0].id));
      await writeAuditLog(tx, {
        tenantId,
        branchId: input.branchId,
        actorUserId: input.actor.userId,
        actorRole: input.actor.roles.map((role) => role.code).join(","),
        action: "table.restored",
        entityType: "table",
        entityId: clash[0].id,
        after: { tableNumber, floor: input.floor ?? "Ground", capacity },
      });
      return { tableId: clash[0].id };
    }

    const rows = await tx
      .insert(diningTables)
      .values({
        tenantId,
        branchId: input.branchId,
        tableNumber,
        floor: input.floor?.trim() || "Ground",
        zone: input.zone?.trim() || null,
        capacity,
        qrToken: randomBytes(12).toString("hex"),
      })
      .returning({ id: diningTables.id });

    await writeAuditLog(tx, {
      tenantId,
      branchId: input.branchId,
      actorUserId: input.actor.userId,
      actorRole: input.actor.roles.map((role) => role.code).join(","),
      action: "table.created",
      entityType: "table",
      entityId: rows[0]!.id,
      after: { tableNumber, floor: input.floor ?? "Ground", capacity },
    });
    return { tableId: rows[0]!.id };
  });
}

export async function updateTable(
  db: Database,
  params: {
    actor: SessionActor;
    tableId: string;
    tableNumber?: string;
    floor?: string;
    zone?: string | null;
    capacity?: number;
    isActive?: boolean;
    rotateToken?: boolean;
  },
): Promise<{ tableId: string }> {
  const rows = await db
    .select({
      tenantId: diningTables.tenantId,
      branchId: diningTables.branchId,
    })
    .from(diningTables)
    .where(eq(diningTables.id, params.tableId))
    .limit(1);
  const table = rows[0];
  if (!table) throw errors.notFound("Table not found.");

  const tenantId = resolveTenantScope(params.actor, table.tenantId);
  assertBranchAccess(params.actor, tenantId, table.branchId);
  assertCan(params.actor, "admin:manage", table.branchId);

  return db.transaction(async (tx) => {
    const patch: Partial<typeof diningTables.$inferInsert> = {};
    if (params.tableNumber !== undefined)
      patch.tableNumber = params.tableNumber.trim();
    if (params.floor !== undefined) patch.floor = params.floor.trim();
    if (params.zone !== undefined) patch.zone = params.zone?.trim() || null;
    if (params.capacity !== undefined) {
      if (
        !Number.isInteger(params.capacity) ||
        params.capacity < 1 ||
        params.capacity > 40
      ) {
        throw errors.validation("Capacity must be between 1 and 40.");
      }
      patch.capacity = params.capacity;
    }
    if (params.isActive !== undefined) patch.isActive = params.isActive;
    if (params.rotateToken) {
      patch.qrToken = randomBytes(12).toString("hex");
      patch.qrTokenRotatedAt = new Date();
    }

    await tx
      .update(diningTables)
      .set(patch)
      .where(eq(diningTables.id, params.tableId));

    await writeAuditLog(tx, {
      tenantId,
      branchId: table.branchId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(","),
      action: params.rotateToken ? "table.token_rotated" : "table.updated",
      entityType: "table",
      entityId: params.tableId,
      // The new token is never written to the audit trail: the entry says it
      // changed, not what it became.
      after: {
        ...patch,
        qrToken: params.rotateToken ? "[changed]" : undefined,
      },
    });
    return { tableId: params.tableId };
  });
}

/** An order that still holds the table: it is not paid, cancelled or voided. */
const OPEN_ORDER_STATUSES = [
  "DRAFT",
  "SUBMITTED",
  "IN_PREP",
  "READY",
  "SERVED",
] as const;

export interface DeleteTableResult {
  readonly tableId: string;
  /** The row is gone from the database. */
  readonly deleted: boolean;
  /** The row is still there but hidden, so the old orders keep their table. */
  readonly hidden: boolean;
}

/**
 * Removes a table from the branch.
 *
 * A table somebody is sitting at, or one that still has an unpaid order, is not
 * removed: the till would lose the order's table and the money with it. Those
 * two cases answer with their own codes so the screen can say which one it is.
 *
 * A table that only has old, closed orders is hidden rather than erased, the
 * same way a menu item that was sold before is hidden: the reports and the old
 * receipts still name the table they were served at.
 */
export async function deleteTable(
  db: Database,
  params: { actor: SessionActor; tableId: string },
): Promise<DeleteTableResult> {
  const rows = await db
    .select({
      tenantId: diningTables.tenantId,
      branchId: diningTables.branchId,
      tableNumber: diningTables.tableNumber,
      status: diningTables.status,
      isActive: diningTables.isActive,
    })
    .from(diningTables)
    .where(eq(diningTables.id, params.tableId))
    .limit(1);
  const table = rows[0];
  if (!table || !table.isActive) throw errors.notFound("Table not found.");

  const tenantId = resolveTenantScope(params.actor, table.tenantId);
  assertBranchAccess(params.actor, tenantId, table.branchId);
  assertCan(params.actor, "admin:manage", table.branchId);

  return db.transaction(async (tx) => {
    const open = await tx
      .select({ id: orders.id, orderNumber: orders.orderNumber })
      .from(orders)
      .where(
        and(
          eq(orders.tableId, params.tableId),
          inArray(orders.status, [...OPEN_ORDER_STATUSES]),
        ),
      )
      .orderBy(desc(orders.createdAt))
      .limit(5);
    if (open.length > 0) {
      throw errors.tableHasOpenOrder(
        `Table ${table.tableNumber} still has ${open.length} open order(s).`,
        [{ field: "orders", message: String(open.length) }],
      );
    }
    if (table.status === "OCCUPIED") {
      throw errors.tableBusy(
        `Table ${table.tableNumber} is occupied right now.`,
      );
    }

    const history = await tx
      .select({ id: orders.id })
      .from(orders)
      .where(eq(orders.tableId, params.tableId))
      .limit(1);

    if (history[0]) {
      await tx
        .update(diningTables)
        .set({ isActive: false, updatedAt: new Date() })
        .where(eq(diningTables.id, params.tableId));
      await writeAuditLog(tx, {
        tenantId,
        branchId: table.branchId,
        actorUserId: params.actor.userId,
        actorRole: params.actor.roles.map((role) => role.code).join(","),
        action: "table.hidden",
        entityType: "table",
        entityId: params.tableId,
        before: { tableNumber: table.tableNumber, status: table.status },
      });
      return { tableId: params.tableId, deleted: false, hidden: true };
    }

    await tx.delete(diningTables).where(eq(diningTables.id, params.tableId));
    await writeAuditLog(tx, {
      tenantId,
      branchId: table.branchId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(","),
      action: "table.deleted",
      entityType: "table",
      entityId: params.tableId,
      before: { tableNumber: table.tableNumber, status: table.status },
    });
    return { tableId: params.tableId, deleted: true, hidden: false };
  });
}
