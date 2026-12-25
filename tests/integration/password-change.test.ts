import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { SEED } from '@/db/seed-data';
import { roles, sessions, userBranches, userRoles, users } from '@/db/schema';
import { createSession, resolveSession } from '@/server/auth/session';
import { hashSecret, verifySecret } from '@/server/auth/password';
import { POST as changePassword } from '@/app/api/auth/change-password/route';
import { resetPersonSecret } from '@/server/services/users-admin';
import { actorFor, closeDb, db, seed } from '../helpers/db';

/**
 * A password somebody else chose has to be replaced by its owner.
 *
 * The account is created with `must_change_password` set, every request carries
 * that flag on the session, and the endpoint clears it only after the person
 * proves they know the current password and picks a new one. The old password
 * stops working on every other device at the same moment.
 */

beforeAll(async () => {
  // The route resolves its own handle from DATABASE_URL; point it at the test
  // database before it is touched for the first time.
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  await seed();
});
afterAll(async () => {
  await closeDb();
});

async function makePerson(email: string, password: string) {
  const roleRow = await db().select({ id: roles.id }).from(roles).where(eq(roles.code, 'WAITER')).limit(1);
  const inserted = await db()
    .insert(users)
    .values({
      tenantId: SEED.org,
      email,
      fullName: 'Password Test',
      passwordHash: await hashSecret(password),
      isActive: true,
      mustChangePassword: true,
    })
    .returning({ id: users.id });
  const userId = inserted[0]!.id;
  await db()
    .insert(userRoles)
    .values({ userId, roleId: roleRow[0]!.id, tenantId: SEED.org, branchId: SEED.branchMaadi });
  await db().insert(userBranches).values({ userId, tenantId: SEED.org, branchId: SEED.branchMaadi });
  return userId;
}

function changeRequest(token: string, body: unknown): Request {
  return new Request('http://local/api/auth/change-password', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: `cms_session=${token}` },
    body: JSON.stringify(body),
  });
}

async function flagOf(userId: string): Promise<boolean> {
  const rows = await db()
    .select({ mustChangePassword: users.mustChangePassword })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return rows[0]!.mustChangePassword;
}

describe('forced password change', () => {
  it('carries the flag on the session until the password is actually changed', async () => {
    const userId = await makePerson('force.me@demo.local', 'Chosen#ByBoss1');
    const session = await createSession(db(), { userId, tenantId: SEED.org });

    const before = await resolveSession(db(), session.token);
    expect(before?.mustChangePassword).toBe(true);

    const response = await changePassword(
      changeRequest(session.token, { currentPassword: 'Chosen#ByBoss1', newPassword: 'MyOwn#Pass2' }),
    );
    expect(response.status).toBe(200);
    expect(await flagOf(userId)).toBe(false);

    const after = await resolveSession(db(), session.token);
    expect(after?.mustChangePassword).toBe(false);
  });

  it('refuses a wrong current password and leaves the flag alone', async () => {
    const userId = await makePerson('wrong.current@demo.local', 'Chosen#ByBoss1');
    const session = await createSession(db(), { userId, tenantId: SEED.org });

    const response = await changePassword(
      changeRequest(session.token, { currentPassword: 'NotIt#AtAll1', newPassword: 'MyOwn#Pass2' }),
    );
    expect(response.status).toBe(401);
    const body = (await response.json()) as { ok: false; error: { code: string } };
    expect(body.error.code).toBe('INVALID_CREDENTIALS');
    expect(await flagOf(userId)).toBe(true);

    // The old password still works, because nothing changed.
    const rows = await db().select({ hash: users.passwordHash }).from(users).where(eq(users.id, userId));
    expect(await verifySecret('Chosen#ByBoss1', rows[0]!.hash)).toBe(true);
  });

  it('refuses reusing the same password and a short one', async () => {
    const userId = await makePerson('reuse@demo.local', 'Chosen#ByBoss1');
    const session = await createSession(db(), { userId, tenantId: SEED.org });

    const same = await changePassword(
      changeRequest(session.token, { currentPassword: 'Chosen#ByBoss1', newPassword: 'Chosen#ByBoss1' }),
    );
    expect(same.status).toBe(422);

    const short = await changePassword(
      changeRequest(session.token, { currentPassword: 'Chosen#ByBoss1', newPassword: 'short' }),
    );
    expect(short.status).toBe(422);
    expect(await flagOf(userId)).toBe(true);
  });

  it('revokes every other session so the old password stops working elsewhere', async () => {
    const userId = await makePerson('two.devices@demo.local', 'Chosen#ByBoss1');
    const tablet = await createSession(db(), { userId, tenantId: SEED.org });
    const office = await createSession(db(), { userId, tenantId: SEED.org });

    const response = await changePassword(
      changeRequest(tablet.token, { currentPassword: 'Chosen#ByBoss1', newPassword: 'MyOwn#Pass2' }),
    );
    expect(response.status).toBe(200);

    expect(await resolveSession(db(), tablet.token)).not.toBeNull();
    expect(await resolveSession(db(), office.token)).toBeNull();

    const rows = await db().select({ hash: users.passwordHash }).from(users).where(eq(users.id, userId));
    expect(await verifySecret('Chosen#ByBoss1', rows[0]!.hash)).toBe(false);
    expect(await verifySecret('MyOwn#Pass2', rows[0]!.hash)).toBe(true);

    const all = await db().select({ revokedAt: sessions.revokedAt }).from(sessions).where(eq(sessions.userId, userId));
    expect(all.filter((row) => row.revokedAt !== null)).toHaveLength(1);
  });

  it('refuses the request when there is no session at all', async () => {
    const response = await changePassword(
      new Request('http://local/api/auth/change-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ currentPassword: 'x', newPassword: 'MyOwn#Pass2' }),
      }),
    );
    expect(response.status).toBe(401);
  });
});

describe('a password chosen by a manager', () => {
  it('forces the person to replace it, while a PIN reset does not', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const userId = await makePerson('reset.target@demo.local', 'First#Choice1');
    // Pretend the person already set their own password.
    await db().update(users).set({ mustChangePassword: false }).where(eq(users.id, userId));

    await resetPersonSecret(db(), { actor: manager, userId, password: 'Manager#Chose1' });
    expect(await flagOf(userId)).toBe(true);

    await db().update(users).set({ mustChangePassword: false }).where(eq(users.id, userId));
    await resetPersonSecret(db(), { actor: manager, userId, pin: '1234' });
    expect(await flagOf(userId)).toBe(false);
  });
});
