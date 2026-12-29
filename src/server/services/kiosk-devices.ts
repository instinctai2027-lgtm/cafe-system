import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';

import type { Database, Db } from '@/db';
import { branches, kioskDevices } from '@/db/schema';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import { writeAuditLog } from './audit';

/**
 * Kiosk devices.
 *
 * Each kiosk is a row with its own credential. The credential is generated on
 * enrolment, returned exactly once, and stored only as a hash - so a copy of the
 * database does not hand out working kiosks. Revoking one device is immediate and
 * is enforced by the order path, not by the tablet: a revoked row stops resolving
 * on the next request, wherever the device is and whatever it remembers.
 *
 * Every enrolment, rotation and revocation is written to the audit trail, with the
 * prefix of the credential (never the credential) so a row in a list can be matched
 * to an event without the secret being recoverable.
 */

/** A credential that cannot be typed by a person and cannot be guessed. */
function newKioskToken(): string {
  return randomBytes(24).toString('base64url');
}

/** What is stored: a hash. The credential is shown once and never kept. */
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export interface KioskDeviceView {
  readonly id: string;
  readonly branchId: string;
  readonly label: string;
  readonly tokenPrefix: string;
  readonly status: 'ACTIVE' | 'REVOKED' | 'EXPIRED';
  readonly lastSeenAt: string | null;
  readonly orderCount: number;
  readonly createdAt: string;
  readonly expiresAt: string | null;
}

function toView(row: typeof kioskDevices.$inferSelect): KioskDeviceView {
  const expired = row.expiresAt !== null && row.expiresAt.getTime() <= Date.now();
  return {
    id: row.id,
    branchId: row.branchId,
    label: row.label,
    tokenPrefix: row.tokenPrefix,
    status: row.revokedAt ? 'REVOKED' : expired ? 'EXPIRED' : 'ACTIVE',
    lastSeenAt: row.lastSeenAt ? row.lastSeenAt.toISOString() : null,
    orderCount: row.orderCount,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
  };
}

async function assertBranchInTenant(db: Db, tenantId: string, branchId: string) {
  const rows = await db
    .select({ id: branches.id })
    .from(branches)
    .where(and(eq(branches.id, branchId), eq(branches.tenantId, tenantId)))
    .limit(1);
  if (!rows[0]) throw errors.notFound('Branch not found.');
}

/**
 * Enrols a kiosk. The returned token is the only time it exists in clear.
 */
export async function enrollKiosk(
  db: Database,
  params: {
    actor: SessionActor;
    branchId: string;
    label: string;
    expiresAt?: Date | null;
  },
): Promise<{ device: KioskDeviceView; token: string }> {
  assertCan(params.actor, 'admin:manage', params.branchId);
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);
  const label = params.label.trim();
  if (label.length < 2) throw errors.validation('Give the kiosk a name you will recognise.');
  await assertBranchInTenant(db, tenantId, params.branchId);

  const token = newKioskToken();
  const prefix = token.slice(0, 6);

  const inserted = await db
    .insert(kioskDevices)
    .values({
      tenantId,
      branchId: params.branchId,
      label,
      tokenHash: hashToken(token),
      tokenPrefix: prefix,
      expiresAt: params.expiresAt ?? null,
      createdByUserId: params.actor.userId,
    })
    .returning();
  const row = inserted[0];
  if (!row) throw errors.internal('The kiosk could not be enrolled.');

  await writeAuditLog(db, {
    tenantId,
    branchId: params.branchId,
    actorUserId: params.actor.userId,
    actorRole: params.actor.roles.map((role) => role.code).join(','),
    action: 'kiosk.enrolled',
    entityType: 'kiosk',
    entityId: row.id,
    after: { label, tokenPrefix: prefix, expiresAt: row.expiresAt?.toISOString() ?? null },
  });

  return { device: toView(row), token };
}

export async function listKiosks(
  db: Db,
  params: { actor: SessionActor; branchId: string },
): Promise<KioskDeviceView[]> {
  assertCan(params.actor, 'admin:manage', params.branchId);
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);

  const rows = await db
    .select()
    .from(kioskDevices)
    .where(and(eq(kioskDevices.tenantId, tenantId), eq(kioskDevices.branchId, params.branchId)))
    .orderBy(desc(kioskDevices.createdAt));
  return rows.map(toView);
}

/**
 * Replaces a device's credential. The old one stops working on the next request.
 */
export async function rotateKiosk(
  db: Database,
  params: { actor: SessionActor; kioskId: string },
): Promise<{ device: KioskDeviceView; token: string }> {
  const found = (
    await db.select().from(kioskDevices).where(eq(kioskDevices.id, params.kioskId)).limit(1)
  )[0];
  if (!found) throw errors.notFound('Kiosk not found.');
  const tenantId = resolveTenantScope(params.actor, found.tenantId);
  assertBranchAccess(params.actor, tenantId, found.branchId);
  assertCan(params.actor, 'admin:manage', found.branchId);
  if (found.revokedAt) {
    throw errors.conflict('This kiosk is revoked. Enrol it again instead of rotating it.');
  }

  const token = newKioskToken();
  const prefix = token.slice(0, 6);
  const updated = await db
    .update(kioskDevices)
    .set({ tokenHash: hashToken(token), tokenPrefix: prefix, lastSeenAt: null })
    .where(and(eq(kioskDevices.id, found.id), eq(kioskDevices.tenantId, tenantId)))
    .returning();
  const row = updated[0];
  if (!row) throw errors.internal('The kiosk could not be rotated.');

  await writeAuditLog(db, {
    tenantId,
    branchId: found.branchId,
    actorUserId: params.actor.userId,
    actorRole: params.actor.roles.map((role) => role.code).join(','),
    action: 'kiosk.rotated',
    entityType: 'kiosk',
    entityId: found.id,
    before: { tokenPrefix: found.tokenPrefix },
    after: { tokenPrefix: prefix },
  });

  return { device: toView(row), token };
}

/** Cuts one device off. The others on the branch keep working. */
export async function revokeKiosk(
  db: Database,
  params: { actor: SessionActor; kioskId: string; reason: string },
): Promise<KioskDeviceView> {
  const found = (
    await db.select().from(kioskDevices).where(eq(kioskDevices.id, params.kioskId)).limit(1)
  )[0];
  if (!found) throw errors.notFound('Kiosk not found.');
  const tenantId = resolveTenantScope(params.actor, found.tenantId);
  assertBranchAccess(params.actor, tenantId, found.branchId);
  assertCan(params.actor, 'admin:manage', found.branchId);
  if (found.revokedAt) return toView(found);

  const reason = params.reason.trim();
  if (reason.length < 3) throw errors.validation('Say why the kiosk is being revoked.');

  const updated = await db
    .update(kioskDevices)
    .set({
      revokedAt: new Date(),
      revokedByUserId: params.actor.userId,
      revokedReason: reason,
    })
    .where(and(eq(kioskDevices.id, found.id), eq(kioskDevices.tenantId, tenantId)))
    .returning();
  const row = updated[0];
  if (!row) throw errors.internal('The kiosk could not be revoked.');

  await writeAuditLog(db, {
    tenantId,
    branchId: found.branchId,
    actorUserId: params.actor.userId,
    actorRole: params.actor.roles.map((role) => role.code).join(','),
    action: 'kiosk.revoked',
    entityType: 'kiosk',
    entityId: found.id,
    after: { label: found.label, tokenPrefix: found.tokenPrefix },
    metadata: { reason },
  });

  return toView(row);
}

export interface ResolvedKiosk {
  readonly deviceId: string;
  readonly tenantId: string;
  readonly branchId: string;
}

/**
 * The kiosk behind a credential, or null.
 *
 * Null for a credential that never existed, one that was revoked, and one that
 * expired: the caller does not get to tell those apart, and the refusal is the
 * same "this kiosk link is no longer active".
 */
export async function resolveKioskByToken(db: Db, token: string): Promise<ResolvedKiosk | null> {
  const rows = await db
    .select({
      id: kioskDevices.id,
      tenantId: kioskDevices.tenantId,
      branchId: kioskDevices.branchId,
      expiresAt: kioskDevices.expiresAt,
    })
    .from(kioskDevices)
    .where(and(eq(kioskDevices.tokenHash, hashToken(token)), isNull(kioskDevices.revokedAt)))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) return null;
  return { deviceId: row.id, tenantId: row.tenantId, branchId: row.branchId };
}

/**
 * Records that a device just placed an order.
 *
 * Called after the order is committed, so a slow counter never blocks a sale; the
 * figure is for the "is this kiosk still in use?" question, not for money.
 */
export async function touchKiosk(db: Db, deviceId: string, ip: string | null): Promise<void> {
  await db
    .update(kioskDevices)
    .set({
      lastSeenAt: new Date(),
      lastSeenIp: ip,
      orderCount: sql`${kioskDevices.orderCount} + 1`,
    })
    .where(eq(kioskDevices.id, deviceId));
}
