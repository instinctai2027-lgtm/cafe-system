import { and, asc, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import { withTransaction, type Database, type Db } from '@/db';
import { auditLogs } from '@/db/schema';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import { hashAuditEntry, writeAuditLog } from './audit';
import { withReadRetry } from '@/db/retry';

export interface AuditRow {
  readonly id: string;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly actorUserId: string | null;
  readonly createdAt: string;
  readonly metadata: unknown;
}

export async function listAuditLog(
  db: Db,
  params: { actor: SessionActor; branchId?: string | null; limit?: number },
): Promise<AuditRow[]> {
  return withReadRetry(() => loadAuditLog(db, params));
}

async function loadAuditLog(
  db: Db,
  params: { actor: SessionActor; branchId?: string | null; limit?: number },
): Promise<AuditRow[]> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  if (params.branchId) {
    assertBranchAccess(params.actor, tenantId, params.branchId);
    assertCan(params.actor, 'audit:read', params.branchId);
  } else {
    assertCan(params.actor, 'audit:read');
  }

  const rows = await db
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      entityType: auditLogs.entityType,
      entityId: auditLogs.entityId,
      actorUserId: auditLogs.actorUserId,
      createdAt: auditLogs.createdAt,
      metadata: auditLogs.metadata,
    })
    .from(auditLogs)
    .where(
      params.branchId
        ? and(eq(auditLogs.tenantId, tenantId), eq(auditLogs.branchId, params.branchId))
        : eq(auditLogs.tenantId, tenantId),
    )
    .orderBy(desc(auditLogs.createdAt))
    .limit(Math.min(params.limit ?? 50, 200));

  return rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
}

/**
 * Retention.
 *
 * The audit log is append-only for the application, but it cannot grow forever:
 * a branch that has been open for years would make every audit screen slow and
 * the table huge. Pruning is an explicit, audited operation with a floor - the
 * caller chooses the window, and anything inside the last 30 days is refused so
 * a mistake cannot erase this month's trail.
 */
export const MINIMUM_RETENTION_DAYS = 30;

export async function pruneAuditLogs(
  db: Database,
  params: { actor: SessionActor; olderThanDays: number },
): Promise<{ deleted: number }> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertCan(params.actor, 'admin:manage');

  const days = Math.floor(params.olderThanDays);
  if (!Number.isFinite(days) || days < MINIMUM_RETENTION_DAYS) {
    throw errors.validation(`Audit entries must be kept for at least ${MINIMUM_RETENTION_DAYS} days.`);
  }

  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  // The append-only trigger allows this delete only inside a transaction that
  // says so; the setting is local to that transaction and disappears with it.
  const removed = await withTransaction(db, async (tx) => {
    await tx.execute(sql`select set_config('app.audit_prune', 'on', true)`);
    return tx
      .delete(auditLogs)
      .where(and(eq(auditLogs.tenantId, tenantId), lt(auditLogs.createdAt, cutoff)))
      .returning({ id: auditLogs.id });
  });

  await writeAuditLog(db, {
    tenantId,
    actorUserId: params.actor.userId,
    actorRole: params.actor.roles.map((role) => role.code).join(','),
    action: 'audit.pruned',
    entityType: 'audit_log',
    entityId: tenantId,
    metadata: { olderThanDays: days, deleted: removed.length },
  });

  return { deleted: removed.length };
}

/**
 * Walk a tenant's chain and report the first place it breaks.
 *
 * Pass/fail is not enough to act on: an auditor needs the row, the index and the
 * reason. The walk is by (createdAt, id), which is the order the writer used.
 */
export interface ChainVerification {
  readonly ok: boolean;
  readonly checked: number;
  /** Leading entries written before the chain existed; they carry no hash. */
  readonly legacyPrefix: number;
  readonly brokenAtIndex: number | null;
  readonly brokenAtId: string | null;
  readonly reason: 'missing_hash' | 'broken_link' | 'broken_hash' | null;
}

export async function verifyAuditChain(
  db: Db,
  params: { actor: SessionActor; tenantId?: string | null },
): Promise<ChainVerification> {
  const tenantId = params.tenantId === undefined ? resolveTenantScope(params.actor, params.actor.tenantId) : params.tenantId;
  assertCan(params.actor, 'audit:read');

  const rows = await db
    .select()
    .from(auditLogs)
    .where(tenantId ? eq(auditLogs.tenantId, tenantId) : isNull(auditLogs.tenantId))
    .orderBy(asc(auditLogs.createdAt), asc(auditLogs.id));

  let previous: string | null = null;
  let legacyPrefix = 0;
  let chainStarted = false;
  for (const [index, row] of rows.entries()) {
    if (!row.entryHash) {
      // Entries written before the chain columns existed have no hash. A run of
      // them at the start is history, not tampering; a gap after the chain has
      // started is a break.
      if (!chainStarted) {
        legacyPrefix += 1;
        continue;
      }
      return {
        ok: false,
        checked: index + 1,
        legacyPrefix,
        brokenAtIndex: index,
        brokenAtId: row.id,
        reason: 'missing_hash',
      };
    }
    chainStarted = true;
    if ((row.prevHash ?? null) !== previous) {
      return {
        ok: false,
        checked: index + 1,
        legacyPrefix,
        brokenAtIndex: index,
        brokenAtId: row.id,
        reason: 'broken_link',
      };
    }
    const expected = hashAuditEntry({
      tenantId: row.tenantId,
      branchId: row.branchId,
      actorUserId: row.actorUserId,
      actorRole: row.actorRole,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      before: row.before,
      after: row.after,
      metadata: row.metadata,
      ip: row.ip,
      userAgent: row.userAgent,
      createdAt: row.createdAt,
      prevHash: row.prevHash,
    });
    if (expected !== row.entryHash) {
      return {
        ok: false,
        checked: index + 1,
        legacyPrefix,
        brokenAtIndex: index,
        brokenAtId: row.id,
        reason: 'broken_hash',
      };
    }
    previous = row.entryHash;
  }

  return { ok: true, checked: rows.length, legacyPrefix, brokenAtIndex: null, brokenAtId: null, reason: null };
}
