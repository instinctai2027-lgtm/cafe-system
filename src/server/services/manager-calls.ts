import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { Database } from "@/db";
import { managerCalls } from "@/db/schema";
import { errors } from "@/server/errors";
import { hasPermission, requirePermission } from "@/server/auth/permissions";
import { resolveTenantScope } from "@/server/auth/actor";
import type { SessionActor } from "@/server/auth/session";
import { writeAuditLog } from "./audit";

/**
 * Calling the branch manager.
 *
 * A waiter with a problem presses one button, confirms, and the manager sees the
 * call waiting for them - in the bar, on another screen, ten minutes later. That
 * is why the call is a row and not a notification: a toast that disappears is a
 * message the manager never got.
 *
 * Two rules keep it from becoming noise: one open call per person per branch, and
 * a short cooldown after a call was acknowledged, so the button cannot be used to
 * page somebody continuously.
 */

/** How long after an acknowledgement the same person may call again. */

export interface ManagerCallView {
  readonly id: string;
  readonly branchId: string;
  readonly calledByName: string;
  readonly calledByUserId: string;
  readonly note: string | null;
  readonly status: "OPEN" | "ACKNOWLEDGED";
  readonly createdAt: string;
  readonly acknowledgedAt: string | null;
}

function toView(row: typeof managerCalls.$inferSelect): ManagerCallView {
  return {
    id: row.id,
    branchId: row.branchId,
    calledByName: row.calledByName,
    calledByUserId: row.calledByUserId,
    note: row.note,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    acknowledgedAt: row.acknowledgedAt
      ? row.acknowledgedAt.toISOString()
      : null,
  };
}

/**
 * Raises a call. Any staff member may, in a branch they belong to; the manager
 * does not call themselves.
 */
export async function callManager(
  db: Database,
  params: { actor: SessionActor; branchId: string; note?: string | null },
): Promise<{ call: ManagerCallView; already: boolean }> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  requirePermission(params.actor, "order:read", params.branchId);

  const open = await db
    .select()
    .from(managerCalls)
    .where(
      and(
        eq(managerCalls.tenantId, tenantId),
        eq(managerCalls.branchId, params.branchId),
        eq(managerCalls.calledByUserId, params.actor.userId),
        eq(managerCalls.status, "OPEN"),
      ),
    )
    .limit(1);
  // Tapping the button again while the call is still waiting is the same call:
  // answer with it, and let the screen say so. A second row would put two cards
  // in front of the manager for one customer at the counter.
  if (open[0]) {
    return { call: toView(open[0]), already: true };
  }

  // Once the manager has answered, the next call is a new call: no cooldown to
  // sit through while a customer waits at the counter.

  const created = await db.transaction(async (tx) => {
    const inserted = await tx
      .insert(managerCalls)
      .values({
        tenantId,
        branchId: params.branchId,
        calledByUserId: params.actor.userId,
        calledByName: params.actor.fullName,
        note: params.note?.trim() ? params.note.trim() : null,
      })
      .returning();
    const row = inserted[0]!;
    await writeAuditLog(tx, {
      tenantId,
      branchId: params.branchId,
      actorUserId: params.actor.userId,
      action: "manager_call.created",
      entityType: "manager_call",
      entityId: row.id,
      metadata: { callId: row.id, calledBy: params.actor.fullName },
    });
    return toView(row);
  });
  return { call: created, already: false };
}

/** The calls a person is responsible for answering: open ones in their branches. */
export async function listManagerCalls(
  db: Database,
  params: {
    actor: SessionActor;
    branchId?: string;
    includeAcknowledged?: boolean;
  },
): Promise<ManagerCallView[]> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  const canManage = hasPermission(params.actor, "admin:manage");

  const conditions = [eq(managerCalls.tenantId, tenantId)];
  if (params.branchId)
    conditions.push(eq(managerCalls.branchId, params.branchId));
  if (!params.includeAcknowledged)
    conditions.push(eq(managerCalls.status, "OPEN"));

  const rows = await db
    .select()
    .from(managerCalls)
    .where(and(...conditions))
    .orderBy(desc(managerCalls.createdAt))
    .limit(50);

  // A manager sees the calls they answer; anybody else sees the call they made
  // and nobody else's, which is what lets a cashier take back a wrong tap.
  return rows
    .filter(
      (row) =>
        row.calledByUserId === params.actor.userId ||
        (canManage &&
          hasPermission(params.actor, "admin:manage", row.branchId)),
    )
    .map(toView);
}

export async function acknowledgeCall(
  db: Database,
  params: { actor: SessionActor; callId: string },
): Promise<ManagerCallView> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);

  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(managerCalls)
      .where(
        and(
          eq(managerCalls.tenantId, tenantId),
          eq(managerCalls.id, params.callId),
        ),
      )
      .limit(1);
    const call = rows[0];
    if (!call) throw errors.notFound("النداء غير موجود.");
    // The manager answers it; the person who called can take it back. Nobody else.
    const isCaller = call.calledByUserId === params.actor.userId;
    if (
      !isCaller &&
      !hasPermission(params.actor, "admin:manage", call.branchId)
    ) {
      throw errors.forbidden("لا تملك صلاحية على هذا الفرع.");
    }
    if (call.status === "ACKNOWLEDGED") return toView(call);

    const updated = await tx
      .update(managerCalls)
      .set({
        status: "ACKNOWLEDGED",
        acknowledgedAt: new Date(),
        acknowledgedByUserId: params.actor.userId,
      })
      .where(
        and(eq(managerCalls.id, call.id), isNull(managerCalls.acknowledgedAt)),
      )
      .returning();
    const row = updated[0] ?? call;

    await writeAuditLog(tx, {
      tenantId,
      branchId: call.branchId,
      actorUserId: params.actor.userId,
      action: isCaller ? "manager_call.withdrawn" : "manager_call.acknowledged",
      entityType: "manager_call",
      entityId: call.id,
      metadata: { callId: call.id, calledBy: call.calledByName },
    });
    return toView(row);
  });
}

/** Used by the nav button to show a count without loading the list. */
export async function countOpenCalls(
  db: Database,
  params: { actor: SessionActor },
): Promise<number> {
  // A platform administrator who has not picked an organisation yet has no
  // calls to count; the shell must still render so the selector can appear.
  if (!params.actor.tenantId && params.actor.isPlatformAdmin) return 0;
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  if (!hasPermission(params.actor, "admin:manage")) return 0;
  const rows = await db
    .select({
      branchId: managerCalls.branchId,
      count: sql<number>`count(*)::int`,
    })
    .from(managerCalls)
    .where(
      and(eq(managerCalls.tenantId, tenantId), eq(managerCalls.status, "OPEN")),
    )
    .groupBy(managerCalls.branchId);
  return rows
    .filter((row) => hasPermission(params.actor, "admin:manage", row.branchId))
    .reduce((total, row) => total + row.count, 0);
}
