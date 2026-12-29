import { and, desc, eq, isNull } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';

import type { Database, Db } from '@/db';
import { ownerPinRecoveries, users } from '@/db/schema';
import { hashSecret, verifySecret } from '@/server/auth/password';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import { writeAuditLog } from './audit';
import { enqueueOutboxEvent } from './outbox';

/**
 * Getting an owner back into their own shop.
 *
 * The rule that makes the owner's PIN worth anything is that nobody can set it
 * but the owner. That rule also means a lost PIN has no in-app way back, so this
 * is the one path, and it is deliberately narrow:
 *
 *   - only a platform administrator can start it, never a branch manager;
 *   - the administrator never sees the current PIN and cannot read it: only a hash
 *     is stored, and nothing here returns one;
 *   - they do not choose the new PIN either. They issue a single-use recovery code,
 *     shown once, and the owner redeems it to set a PIN only they know;
 *   - the code expires, works once, and starting one is written to the audit trail
 *     with the reason and how the caller identified the person;
 *   - the owner is notified, so a recovery they did not ask for is visible to them
 *     rather than silent.
 *
 * The rows live in a table rather than in memory because the app runs as several
 * serverless instances: a code held in one process would fail on the next request.
 */

const RECOVERY_TTL_MINUTES = 30;

export interface RecoveryTicket {
  /** Shown once, to the administrator, to hand to the owner out of band. */
  readonly code: string;
  readonly expiresAt: string;
  readonly ownerName: string;
}

function requirePlatformAdmin(actor: SessionActor): void {
  if (!actor.isPlatformAdmin) {
    throw errors.forbidden('Only a platform administrator can start an owner PIN recovery.');
  }
}

export async function startOwnerPinRecovery(
  db: Database,
  params: { actor: SessionActor; userId: string; identityCheck: string },
): Promise<RecoveryTicket> {
  requirePlatformAdmin(params.actor);
  const identityCheck = params.identityCheck.trim();
  if (identityCheck.length < 10) {
    throw errors.validation('Say how the person was identified before starting a recovery.', [
      { field: 'identityCheck', message: 'Too short to be an identity check' },
    ]);
  }

  const tenantId = params.actor.tenantId;
  if (!tenantId) {
    throw errors.validation('Choose the organisation this owner belongs to.');
  }
  const owner = (
    await db
      .select({ id: users.id, fullName: users.fullName, tenantId: users.tenantId })
      .from(users)
      .where(and(eq(users.id, params.userId), eq(users.tenantId, tenantId)))
      .limit(1)
  )[0];
  if (!owner || !owner.tenantId) throw errors.notFound('Person not found.');
  const ownerTenantId = owner.tenantId;

  const code = randomBytes(18).toString('base64url');
  const expiresAt = new Date(Date.now() + RECOVERY_TTL_MINUTES * 60_000);

  await db.transaction(async (tx) => {
    // Any earlier unredeemed code is retired: one live recovery at a time.
    await tx
      .update(ownerPinRecoveries)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(ownerPinRecoveries.tenantId, ownerTenantId),
          eq(ownerPinRecoveries.userId, owner.id),
          isNull(ownerPinRecoveries.usedAt),
          isNull(ownerPinRecoveries.revokedAt),
        ),
      );

    await tx.insert(ownerPinRecoveries).values({
      tenantId: ownerTenantId,
      userId: owner.id,
      codeHash: await hashSecret(code),
      expiresAt,
      createdByUserId: params.actor.userId,
      identityCheck,
    });

    await writeAuditLog(tx, {
      tenantId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(','),
      action: 'owner.pin_recovery_started',
      entityType: 'user',
      entityId: owner.id,
      after: { expiresAt: expiresAt.toISOString() },
      // Neither the code nor the current PIN is written here: the trail records
      // that a recovery happened, not the secret that came of it.
      metadata: { identityCheck, platformAdmin: true },
    });

    await enqueueOutboxEvent(tx, {
      tenantId,
      type: 'owner.pin_recovery_started',
      payload: {
        userId: owner.id,
        ownerName: owner.fullName,
        expiresAt: expiresAt.toISOString(),
        message:
          'A PIN recovery was started for your account. If this was not you, contact your provider now.',
      },
    });
  });

  return { code, expiresAt: expiresAt.toISOString(), ownerName: owner.fullName };
}

/**
 * Redeems a recovery code and sets the owner's own PIN.
 *
 * The code is checked against its hash, must not have expired, and is marked used
 * inside the same transaction that changes the PIN, so it cannot be replayed.
 */
export async function redeemOwnerPinRecovery(
  db: Database,
  params: { userId: string; code: string; newPin: string },
): Promise<{ userId: string }> {
  if (!/^\d{4,6}$/.test(params.newPin)) {
    throw errors.validation('An approval PIN is 4 to 6 digits.');
  }

  const row = (
    await db
      .select()
      .from(ownerPinRecoveries)
      .where(
        and(
          eq(ownerPinRecoveries.userId, params.userId),
          isNull(ownerPinRecoveries.usedAt),
          isNull(ownerPinRecoveries.revokedAt),
        ),
      )
      .orderBy(desc(ownerPinRecoveries.createdAt))
      .limit(1)
  )[0];
  if (!row) throw errors.forbidden('There is no recovery waiting for this account.');
  if (row.expiresAt.getTime() <= Date.now()) {
    throw errors.forbidden('That recovery code has expired. Start again.');
  }
  if (!(await verifySecret(params.code, row.codeHash))) {
    throw errors.forbidden('That recovery code is not valid.');
  }

  const pinHash = await hashSecret(params.newPin);
  await db.transaction(async (tx) => {
    const claimed = await tx
      .update(ownerPinRecoveries)
      .set({ usedAt: new Date() })
      .where(and(eq(ownerPinRecoveries.id, row.id), isNull(ownerPinRecoveries.usedAt)))
      .returning({ id: ownerPinRecoveries.id });
    if (!claimed[0]) throw errors.forbidden('That recovery code has already been used.');

    await tx.update(users).set({ pinHash, updatedAt: new Date() }).where(eq(users.id, params.userId));

    await writeAuditLog(tx, {
      tenantId: row.tenantId,
      actorUserId: params.userId,
      actorRole: 'OWNER',
      action: 'owner.pin_recovery_redeemed',
      entityType: 'user',
      entityId: params.userId,
      after: { pinChanged: true },
    });
  });

  return { userId: params.userId };
}

/** Whether a recovery is waiting, for the sign-in screen. Never returns the code. */
export async function ownerRecoveryStatus(
  db: Db,
  userId: string,
): Promise<{ pending: boolean; expiresAt: string | null }> {
  const row = (
    await db
      .select({ expiresAt: ownerPinRecoveries.expiresAt })
      .from(ownerPinRecoveries)
      .where(
        and(
          eq(ownerPinRecoveries.userId, userId),
          isNull(ownerPinRecoveries.usedAt),
          isNull(ownerPinRecoveries.revokedAt),
        ),
      )
      .orderBy(desc(ownerPinRecoveries.createdAt))
      .limit(1)
  )[0];
  if (!row || row.expiresAt.getTime() <= Date.now()) return { pending: false, expiresAt: null };
  return { pending: true, expiresAt: row.expiresAt.toISOString() };
}
