import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { SEED } from '@/db/seed-data';
import { roles, userBranches, userRoles, users } from '@/db/schema';
import { hasPermission } from '@/server/auth/permissions';
import { hashSecret } from '@/server/auth/password';
import { listBranchesForActor } from '@/server/services/branches';
import { createPerson, listUserDirectory, setPersonRole } from '@/server/services/users-admin';
import { AppError } from '@/server/errors';
import { actorFor, closeDb, db, seed } from '../helpers/db';

/**
 * The tenant owner role.
 *
 * A cafe's owner runs the whole organisation - every branch - but is not a
 * platform administrator: the role deliberately has no `platform:cross_tenant`,
 * so it cannot reach another tenant. Only an owner may create another owner,
 * because a partnership has several equal owners and none of them is above the
 * others. A branch role, by contrast, is pinned to one branch.
 */

beforeAll(async () => {
  await seed();
});
afterAll(async () => {
  await closeDb();
});

async function makeOwnerAccount(email: string): Promise<string> {
  const roleRow = await db().select({ id: roles.id }).from(roles).where(eq(roles.code, 'OWNER')).limit(1);
  const inserted = await db()
    .insert(users)
    .values({
      tenantId: SEED.org,
      email,
      fullName: 'Owner',
      passwordHash: await hashSecret('Owner#Pass1'),
      isActive: true,
    })
    .returning({ id: users.id });
  const userId = inserted[0]!.id;
  // No branch on the assignment: an owner covers the whole organisation.
  await db().insert(userRoles).values({ userId, roleId: roleRow[0]!.id, tenantId: SEED.org, branchId: null });
  return userId;
}

describe('owner role', () => {
  it('has no cross-tenant power', () => {
    const owner = {
      roles: [{ code: 'OWNER' as const, branchId: null }],
      isPlatformAdmin: false,
      branchIds: [] as string[],
    };
    expect(hasPermission(owner, 'platform:cross_tenant')).toBe(false);
    expect(hasPermission(owner, 'admin:manage')).toBe(true);
    expect(hasPermission(owner, 'audit:read')).toBe(true);
    // A branch role is still held to its branch.
    const waiter = { roles: [{ code: 'WAITER' as const, branchId: SEED.branchMaadi }], isPlatformAdmin: false, branchIds: [SEED.branchMaadi] };
    expect(hasPermission(waiter, 'order:create', SEED.branchZayed)).toBe(false);
    expect(hasPermission(owner, 'order:create', SEED.branchZayed)).toBe(true);
  });

  it('lets an owner create another owner from the people screen, with no branch', async () => {
    await makeOwnerAccount('first.owner@demo.local');
    const owner = await actorFor('first.owner@demo.local');

    const created = await createPerson(db(), {
      actor: owner,
      email: 'Partner@Demo.local',
      fullName: 'Second Owner',
      password: 'Partner#Pass1',
      roleCode: 'OWNER',
      branchId: null,
    });

    const directory = await listUserDirectory(db(), { actor: owner });
    const person = directory.find((row) => row.id === created.userId);
    expect(person?.roles.map((role) => role.code)).toEqual(['OWNER']);
    expect(person?.branches).toEqual([]);

    const assignments = await db()
      .select({ branchId: userRoles.branchId })
      .from(userRoles)
      .where(eq(userRoles.userId, created.userId));
    expect(assignments).toEqual([{ branchId: null }]);

    // A new person's password was chosen by the owner, so it must be replaced.
    const createdRow = await db()
      .select({ mustChangePassword: users.mustChangePassword })
      .from(users)
      .where(eq(users.id, created.userId));
    expect(createdRow[0]!.mustChangePassword).toBe(true);
  });

  it('gives the new owner every branch of the organisation', async () => {
    const owner = await actorFor('partner@demo.local');
    const branches = await listBranchesForActor(db(), owner);
    expect(branches.map((branch) => branch.name).sort()).toEqual(['Maadi', 'Sheikh Zayed'].sort());

    // and can work in any of them
    const directory = await listUserDirectory(db(), { actor: owner });
    expect(directory.length).toBeGreaterThan(0);
  });

  it('refuses an owner to a branch manager', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    await expect(
      createPerson(db(), {
        actor: manager,
        email: 'sneaky.owner@demo.local',
        fullName: 'Sneaky Owner',
        password: 'Sneaky#Pass1',
        roleCode: 'OWNER',
        branchId: null,
      }),
    ).rejects.toBeInstanceOf(AppError);

    await expect(
      setPersonRole(db(), {
        actor: manager,
        userId: SEED.users.waiterMaadi,
        roleCode: 'OWNER',
        branchId: null,
      }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it('clears the old branch rows when someone becomes an owner, and pins them again on the way back', async () => {
    const owner = await actorFor('first.owner@demo.local');
    const target = SEED.users.waiterMaadi;

    await setPersonRole(db(), { actor: owner, userId: target, roleCode: 'OWNER', branchId: null });
    const asOwner = await db().select({ branchId: userBranches.branchId }).from(userBranches).where(eq(userBranches.userId, target));
    expect(asOwner).toEqual([]);

    await setPersonRole(db(), { actor: owner, userId: target, roleCode: 'CASHIER', branchId: SEED.branchZayed });
    const asCashier = await db().select({ branchId: userBranches.branchId }).from(userBranches).where(eq(userBranches.userId, target));
    expect(asCashier).toEqual([{ branchId: SEED.branchZayed }]);

    const roles_ = await db()
      .select({ branchId: userRoles.branchId })
      .from(userRoles)
      .where(and(eq(userRoles.userId, target), eq(userRoles.tenantId, SEED.org)));
    expect(roles_).toEqual([{ branchId: SEED.branchZayed }]);

    // Put the demo waiter back so later tests and a re-seed see the usual state.
    await setPersonRole(db(), { actor: owner, userId: target, roleCode: 'WAITER', branchId: SEED.branchMaadi });
  });
});
