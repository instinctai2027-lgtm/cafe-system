import { createHash } from 'node:crypto';
import { desc, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { auditLogs } from '@/db/schema';

/**
 * Audit log.
 *
 * Two rules: an entry is written inside the same transaction as the change it
 * describes (so the log cannot drift from reality), and secrets never enter it.
 * The sanitiser is defence in depth: callers are expected not to pass a
 * password, PIN or session token in the first place.
 */

export interface AuditEntry {
  readonly tenantId: string | null;
  readonly branchId?: string | null;
  readonly actorUserId?: string | null;
  readonly actorRole?: string | null;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly before?: unknown;
  readonly after?: unknown;
  readonly metadata?: Record<string, unknown> | null;
  readonly ip?: string | null;
  readonly userAgent?: string | null;
}

const SENSITIVE_KEY = /(password|passwd|pin|secret|token|authorization|cookie|hash)/i;

export function sanitizeForAudit(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (depth > 6) return '[depth-limit]';
  if (Array.isArray(value)) return value.map((entry) => sanitizeForAudit(entry, depth + 1));
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      result[key] = SENSITIVE_KEY.test(key) ? '[redacted]' : sanitizeForAudit(entry, depth + 1);
    }
    return result;
  }
  return value;
}

/**
 * Hash chain.
 *
 * Every entry carries the hash of the one before it in the same tenant, so
 * deleting or editing a row in the middle of the log breaks every hash after it
 * and `verifyAuditChain` says where. The chain is per tenant and per platform
 * (tenant_id null), and inserts take an advisory lock for that tenant so two
 * concurrent writes cannot both claim the same predecessor.
 */
export interface ChainFields {
  readonly tenantId: string | null;
  readonly branchId: string | null;
  readonly actorUserId: string | null;
  readonly actorRole: string | null;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly before: unknown;
  readonly after: unknown;
  readonly metadata: unknown;
  readonly ip: string | null;
  readonly userAgent: string | null;
  readonly createdAt: Date;
  readonly prevHash: string | null;
}

/**
 * Key order matters to a hash and jsonb does not preserve it, so every object is
 * rebuilt with sorted keys before hashing. Without this the same entry hashes
 * differently after a round trip through the database.
 */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) sorted[key] = canonical(source[key]);
    return sorted;
  }
  return value;
}

export function hashAuditEntry(fields: ChainFields): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        fields.tenantId,
        fields.branchId,
        fields.actorUserId,
        fields.actorRole,
        fields.action,
        fields.entityType,
        fields.entityId,
        canonical(fields.before),
        canonical(fields.after),
        canonical(fields.metadata),
        fields.ip,
        fields.userAgent,
        fields.createdAt.toISOString(),
        fields.prevHash,
      ]),
    )
    .digest('hex');
}

export async function writeAuditLog(db: Db, entry: AuditEntry): Promise<void> {
  const tenantId = entry.tenantId ?? null;
  const chainKey = tenantId ?? 'platform';
  await db.execute(sql`select pg_advisory_xact_lock(hashtext(${chainKey}))`);

  const previous = await db
    .select({ entryHash: auditLogs.entryHash })
    .from(auditLogs)
    .where(tenantId ? eq(auditLogs.tenantId, tenantId) : isNull(auditLogs.tenantId))
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(1);
  const prevHash = previous[0]?.entryHash ?? null;

  const fields: ChainFields = {
    tenantId,
    branchId: entry.branchId ?? null,
    actorUserId: entry.actorUserId ?? null,
    actorRole: entry.actorRole ?? null,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId,
    before: entry.before === undefined ? null : sanitizeForAudit(entry.before),
    after: entry.after === undefined ? null : sanitizeForAudit(entry.after),
    metadata: entry.metadata ? (sanitizeForAudit(entry.metadata) as Record<string, unknown>) : null,
    ip: entry.ip ?? null,
    userAgent: entry.userAgent ?? null,
    createdAt: new Date(),
    prevHash,
  };

  await db.insert(auditLogs).values({
    tenantId: fields.tenantId,
    branchId: fields.branchId,
    actorUserId: fields.actorUserId,
    actorRole: fields.actorRole,
    action: fields.action,
    entityType: fields.entityType,
    entityId: fields.entityId,
    before: fields.before,
    after: fields.after,
    metadata: fields.metadata as Record<string, unknown> | null,
    ip: fields.ip,
    userAgent: fields.userAgent,
    createdAt: fields.createdAt,
    prevHash,
    entryHash: hashAuditEntry(fields),
  });
}
