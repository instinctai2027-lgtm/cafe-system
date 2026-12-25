import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { SEED } from '@/db/seed-data';
import { roles, userRoles, users } from '@/db/schema';
import { hasPermission } from '@/server/auth/permissions';
import { hashSecret } from '@/server/auth/password';
import { listBranchesForActor, updateBranchSettings } from '@/server/services/branches';
import { createPerson } from '@/server/services/users-admin';
import type { SessionActor } from '@/server/auth/session';
import { db, seed, closeDb, actorFor } from '../helpers/db';

/**
 * A cafe run by partners has more than one owner.
 *
 * These tests say exactly what the model does and does not allow today:
 *
 * - the schema has no single-owner constraint and no "primary owner" column, so
 *   two tenant-wide owners coexist and neither is limited to a branch;
 * - but `createPerson` refuses to create a SUPER_ADMIN at all ("Platform
 *   administrators are not created from a branch console"), so an owner cannot
 *   be added from the app yet - only a seed or a script can.
 */

beforeAll(async () => {
  await seed();
});
afterAll(async () => {
  await closeDb();
});

async function makeOwner(email: string, name: string): Promise<SessionActor> {
  const roleRows = await db().select({ id: roles.id }).from(roles).where(eq(roles.code, 'SUPER_ADMIN')).limit(1);
  const roleId = roleRows[0]!.id;
  const inserted = await db()
    .insert(users)
    .values({
      tenantId: SEED.org,
      email,
      fullName: name,
      passwordHash: await hashSecret('Owner#Pass1'),
      isActive: true,
    })
    .returning({ id: users.id });
  const userId = inserted[0]!.id;
  // branchId null = tenant-wide, which is what an owner is.
  await db().insert(userRoles).values({ userId, roleId, tenantId: SEED.org, branchId: null });
  return {
    sessionId: 'test',
    userId,
    tenantId: SEED.org,
    isPlatformAdmin: false,
    email,
    fullName: name,
    roles: [{ code: 'SUPER_ADMIN', branchId: null }],
    branchIds: [],
    mustChangePassword: false,
    expiresAt: new Date(Date.now() + 60_000),
  };
}

describe('two owners in one organisation', () => {
  it('coexist, both see every branch, and neither is limited to one', async () => {
    const first = await makeOwner('owner.one@demo.local', 'Owner One');
    const second = await makeOwner('owner.two@demo.local', 'Owner Two');

    for (const owner of [first, second]) {
      expect(hasPermission(owner, 'admin:manage', SEED.branchMaadi)).toBe(true);
      expect(hasPermission(owner, 'admin:manage', SEED.branchZayed)).toBe(true);
      const branches = await listBranchesForActor(db(), owner);
      expect(branches.map((branch) => branch.name).sort()).toEqual(['Maadi', 'Sheikh Zayed']);
    }
  });

  it('lets the second owner change a branch the first did not touch', async () => {
    const second = await makeOwner('owner.three@demo.local', 'Owner Three');
    const updated = await updateBranchSettings(db(), {
      actor: second,
      branchId: SEED.branchZayed,
      serviceChargeBp: 700,
    });
    expect(updated.serviceChargeBp).toBe(700);
  });

  it('refuses to create an owner from the branch console, which is the gap', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    await expect(
      createPerson(db(), {
        actor: manager,
        email: 'owner.four@demo.local',
        fullName: 'Owner Four',
        password: 'Owner#Pass1',
        roleCode: 'SUPER_ADMIN',
        branchId: null,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
