import { and, eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { auditLogs, outboxEvents, roles, userRoles, users } from '@/db/schema';
import { SEED } from '@/db/seed-data';
import {
  ownerRecoveryStatus,
  redeemOwnerPinRecovery,
  startOwnerPinRecovery,
} from '@/server/services/owner-pin-recovery';
import { resetPersonSecret } from '@/server/services/users-admin';
import { verifyManagerPin } from '@/server/services/manager-approval';
import { actorFor, closeDb, db, seed } from '../helpers/db';

/**
 * An owner who loses their PIN.
 *
 * Nobody in the shop can set it - that is what makes it worth something - so the
 * way back runs through a platform administrator who cannot read the current PIN,
 * cannot choose the new one, and leaves a trail behind them.
 */

beforeEach(async () => {
  await seed();
});

afterAll(async () => {
  await closeDb();
});

async function makeOwner(email: string) {
  const row = (await db().select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1))[0]!;
  const ownerRole = (await db().select({ id: roles.id }).from(roles).where(eq(roles.code, 'OWNER')).limit(1))[0]!;
  const existing = await db()
    .select({ roleId: userRoles.roleId })
    .from(userRoles)
    .where(and(eq(userRoles.userId, row.id), eq(userRoles.roleId, ownerRole.id)));
  if (existing.length === 0) {
    await db().insert(userRoles).values({ userId: row.id, roleId: ownerRole.id, branchId: null });
  }
  return row.id;
}

/** A session actor with the platform administrator flag. */
async function platformAdmin() {
  const base = await actorFor('manager.maadi@demo.local');
  return { ...base, isPlatformAdmin: true };
}

describe('starting a recovery', () => {
  it('is refused to a branch manager, even one who can manage staff', async () => {
    const ownerId = await makeOwner('manager.maadi@demo.local');
    const manager = await actorFor('manager.zayed@demo.local');

    let code = '';
    try {
      await startOwnerPinRecovery(db(), {
        actor: manager,
        userId: ownerId,
        identityCheck: 'called the shop landline and recognised the voice',
      });
    } catch (error) {
      code = (error as { code?: string }).code ?? '';
    }
    expect(code).toBe('FORBIDDEN');
  });

  it('needs a written identity check', async () => {
    const ownerId = await makeOwner('manager.maadi@demo.local');
    const admin = await platformAdmin();

    let code = '';
    try {
      await startOwnerPinRecovery(db(), { actor: admin, userId: ownerId, identityCheck: 'ok' });
    } catch (error) {
      code = (error as { code?: string }).code ?? '';
    }
    expect(code).toBe('VALIDATION_ERROR');
  });

  it('issues a one-time code, records who did it, and tells the owner', async () => {
    const ownerId = await makeOwner('manager.maadi@demo.local');
    const admin = await platformAdmin();

    const ticket = await startOwnerPinRecovery(db(), {
      actor: admin,
      userId: ownerId,
      identityCheck: 'video call with the owner holding their national id',
    });
    expect(ticket.code.length).toBeGreaterThan(20);

    const entries = await db()
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, ownerId), eq(auditLogs.action, 'owner.pin_recovery_started')));
    expect(entries).toHaveLength(1);
    // The trail says a recovery happened; it does not carry the code or the PIN.
    expect(JSON.stringify(entries[0]?.after ?? {})).not.toContain(ticket.code);
    expect(JSON.stringify(entries[0]?.metadata ?? {})).not.toContain(ticket.code);

    const notified = await db()
      .select()
      .from(outboxEvents)
      .where(eq(outboxEvents.type, 'owner.pin_recovery_started'));
    expect(notified.length).toBeGreaterThanOrEqual(1);

    expect((await ownerRecoveryStatus(db(), ownerId)).pending).toBe(true);
  });
});

describe('redeeming it', () => {
  it('sets the owner PIN once, and the old PIN stops working', async () => {
    const ownerId = await makeOwner('manager.maadi@demo.local');
    const admin = await platformAdmin();
    const ticket = await startOwnerPinRecovery(db(), {
      actor: admin,
      userId: ownerId,
      identityCheck: 'in person at the branch, with id',
    });

    await redeemOwnerPinRecovery(db(), { userId: ownerId, code: ticket.code, newPin: '4321' });

    const approved = await verifyManagerPin(db(), {
      tenantId: SEED.org,
      branchId: SEED.branchMaadi,
      pin: '4321',
    });
    expect(approved.managerUserId).toBe(ownerId);

    // Second use of the same code is refused.
    let code = '';
    try {
      await redeemOwnerPinRecovery(db(), { userId: ownerId, code: ticket.code, newPin: '1111' });
    } catch (error) {
      code = (error as { code?: string }).code ?? '';
    }
    expect(code).toBe('FORBIDDEN');
    expect((await ownerRecoveryStatus(db(), ownerId)).pending).toBe(false);
  });

  it('refuses a code that does not match', async () => {
    const ownerId = await makeOwner('manager.maadi@demo.local');
    const admin = await platformAdmin();
    await startOwnerPinRecovery(db(), {
      actor: admin,
      userId: ownerId,
      identityCheck: 'called on the registered number and answered the questions',
    });

    let code = '';
    try {
      await redeemOwnerPinRecovery(db(), { userId: ownerId, code: 'not-the-code', newPin: '4321' });
    } catch (error) {
      code = (error as { code?: string }).code ?? '';
    }
    expect(code).toBe('FORBIDDEN');
  });

  it('still refuses a manager trying to set the owner PIN directly', async () => {
    const ownerId = await makeOwner('manager.maadi@demo.local');
    const otherManager = await actorFor('manager.zayed@demo.local');
    let code = '';
    try {
      await resetPersonSecret(db(), { actor: otherManager, userId: ownerId, pin: '1111' });
    } catch (error) {
      code = (error as { code?: string }).code ?? '';
    }
    expect(code).toBe('FORBIDDEN');
  });
});
