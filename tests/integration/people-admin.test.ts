import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '@/db/seed-data';
import {
  createPerson,
  listUserDirectory,
  resetPersonSecret,
  setPersonActive,
  setPersonRole,
} from '@/server/services/users-admin';
import { listAuditLog } from '@/server/services/audit-read';
import { verifySecret } from '@/server/auth/password';
import { sessions, users } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { AppError } from '@/server/errors';
import { actorFor, closeDb, db, seed } from '../helpers/db';

beforeAll(async () => {
  await seed();
});
afterAll(async () => {
  await closeDb();
});

describe('people management', () => {
  it('creates a person with a role and a branch, and lists them', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const created = await createPerson(db(), {
      actor: manager,
      email: 'New.Barista@Demo.local',
      fullName: 'New Barista',
      password: 'Demo#Pass1',
      roleCode: 'BARISTA',
      branchId: SEED.branchMaadi,
    });

    const directory = await listUserDirectory(db(), { actor: manager });
    const person = directory.find((row) => row.id === created.userId);
    expect(person?.email).toBe('new.barista@demo.local');
    expect(person?.roles.map((role) => role.code)).toContain('BARISTA');
    expect(person?.branches).toContain('Maadi');
    expect(person?.isActive).toBe(true);
  });

  it('refuses a duplicate email, a weak password and a platform-admin role', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    await expect(
      createPerson(db(), {
        actor: manager,
        email: 'waiter.maadi@demo.local',
        fullName: 'Copy Cat',
        password: 'Demo#Pass1',
        roleCode: 'WAITER',
        branchId: SEED.branchMaadi,
      }),
    ).rejects.toBeInstanceOf(AppError);

    await expect(
      createPerson(db(), {
        actor: manager,
        email: 'weak@demo.local',
        fullName: 'Weak Password',
        password: 'short',
        roleCode: 'WAITER',
        branchId: SEED.branchMaadi,
      }),
    ).rejects.toBeInstanceOf(AppError);

    await expect(
      createPerson(db(), {
        actor: manager,
        email: 'super@demo.local',
        fullName: 'Super Person',
        password: 'Demo#Pass1',
        roleCode: 'SUPER_ADMIN',
        branchId: null,
      }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it('changes a role and writes an audit entry', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const created = await createPerson(db(), {
      actor: manager,
      email: 'promote.me@demo.local',
      fullName: 'Promote Me',
      password: 'Demo#Pass1',
      roleCode: 'WAITER',
      branchId: SEED.branchMaadi,
    });

    await setPersonRole(db(), {
      actor: manager,
      userId: created.userId,
      roleCode: 'CASHIER',
      branchId: SEED.branchMaadi,
    });

    const directory = await listUserDirectory(db(), { actor: manager });
    const person = directory.find((row) => row.id === created.userId);
    expect(person?.roles.map((role) => role.code)).toEqual(['CASHIER']);

    const audit = await listAuditLog(db(), { actor: manager, limit: 50 });
    expect(audit.some((entry) => entry.action === 'user.role_change' && entry.entityId === created.userId)).toBe(true);
  });

  it('deactivates a person but refuses self-deactivation', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const created = await createPerson(db(), {
      actor: manager,
      email: 'leaver@demo.local',
      fullName: 'Leaving Person',
      password: 'Demo#Pass1',
      roleCode: 'WAITER',
      branchId: SEED.branchMaadi,
    });

    await setPersonActive(db(), { actor: manager, userId: created.userId, isActive: false });
    const directory = await listUserDirectory(db(), { actor: manager });
    expect(directory.find((row) => row.id === created.userId)?.isActive).toBe(false);

    await expect(
      setPersonActive(db(), { actor: manager, userId: manager.userId, isActive: false }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it('searches the directory by name or email', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const byName = await listUserDirectory(db(), { actor: manager, query: 'youssef' });
    expect(byName.map((row) => row.email)).toEqual(['waiter.maadi@demo.local']);

    const byEmail = await listUserDirectory(db(), { actor: manager, query: 'cashier.zayed' });
    expect(byEmail).toHaveLength(1);
    expect(byEmail[0]!.email).toBe('cashier.zayed@demo.local');

    const none = await listUserDirectory(db(), { actor: manager, query: 'nobody-here' });
    expect(none).toHaveLength(0);
  });

  it('refuses a role the actor cannot manage', async () => {
    const waiter = await actorFor('waiter.maadi@demo.local');
    await expect(
      createPerson(db(), {
        actor: waiter,
        email: 'sneaky@demo.local',
        fullName: 'Sneaky Person',
        password: 'Demo#Pass1',
        roleCode: 'WAITER',
        branchId: SEED.branchMaadi,
      }),
    ).rejects.toBeInstanceOf(AppError);
  });
});

describe('secret reset', () => {
  it('replaces the password and drops the person\u2019s sessions', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const created = await createPerson(db(), {
      actor: manager,
      email: 'forgetful@demo.local',
      fullName: 'Forgetful Person',
      password: 'Demo#Pass1',
      roleCode: 'WAITER',
      branchId: SEED.branchMaadi,
    });

    await db().insert(sessions).values({
      userId: created.userId,
      tenantId: SEED.org,
      tokenHash: 'forgetful-token-hash',
      expiresAt: new Date(Date.now() + 3_600_000),
    });

    const result = await resetPersonSecret(db(), {
      actor: manager,
      userId: created.userId,
      password: 'BrandNew#Pass2',
      pin: '1357',
    });
    expect(result.changed.sort()).toEqual(['password', 'pin']);

    const row = (await db().select().from(users).where(eq(users.id, created.userId)).limit(1))[0]!;
    expect(await verifySecret('BrandNew#Pass2', row.passwordHash)).toBe(true);
    expect(await verifySecret('Demo#Pass1', row.passwordHash)).toBe(false);
    expect(await verifySecret('1357', row.pinHash!)).toBe(true);

    const left = await db().select().from(sessions).where(eq(sessions.userId, created.userId));
    expect(left).toHaveLength(0);
  });

  it('refuses a weak password and an empty change', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    await expect(
      resetPersonSecret(db(), { actor: manager, userId: SEED.users.waiterMaadi, password: 'short' }),
    ).rejects.toBeInstanceOf(AppError);
    await expect(
      resetPersonSecret(db(), { actor: manager, userId: SEED.users.waiterMaadi }),
    ).rejects.toBeInstanceOf(AppError);
  });
});
