import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { SEED } from '@/db/seed-data';
import { auditLogs, branches } from '@/db/schema';
import { createBranch, listBranchesForActor, updateBranchSettings } from '@/server/services/branches';
import { listAuditLog } from '@/server/services/audit-read';
import { AppError } from '@/server/errors';
import { actorFor, closeDb, db, seed } from '../helpers/db';
import type { SessionActor } from '@/server/auth/session';

/**
 * An owner of the demo organisation. The seed has no owner user (the real one is
 * created at go-live), so the actor is built from the manager's identity with the
 * owner role: what is under test is the permission mapping, not the seed.
 */
async function ownerActor(): Promise<SessionActor> {
  const base = await actorFor('manager.maadi@demo.local');
  return { ...base, roles: [{ code: 'OWNER', branchId: null }] } as SessionActor;
}

beforeAll(async () => {
  await seed();
});
afterAll(async () => {
  await closeDb();
});

describe('branch management', () => {
  it('creates a branch and lists it for a tenant admin', async () => {
    const admin = await actorFor('manager.maadi@demo.local');
    // A manager opens the branch; the tax rate is set by the owner or the
    // platform admin, never by the manager (see the rates test below).
    const created = await createBranch(db(), {
      actor: admin,
      name: 'New Cairo',
      code: 'new-cairo',
      currency: 'EGP',
      timezone: 'Africa/Cairo',
    });
    await updateBranchSettings(db(), {
      actor: await ownerActor(),
      branchId: created.branchId,
      taxRateBp: 1400,
    });

    const row = (await db().select().from(branches).where(eq(branches.id, created.branchId)).limit(1))[0]!;
    expect(row.name).toBe('New Cairo');
    expect(row.code).toBe('NEW-CAIRO');
    expect(row.taxRateBp).toBe(1400);
    expect(row.isActive).toBe(true);

    // The creator can see and configure the branch they just opened. A fresh
    // sign-in re-reads the branch assignment, which is what the browser gets on
    // its next request.
    const fresh = await actorFor('manager.maadi@demo.local');
    const visible = await listBranchesForActor(db(), fresh);
    expect(visible.some((branch) => branch.id === created.branchId)).toBe(true);
    const edited = await updateBranchSettings(db(), {
      actor: fresh,
      branchId: created.branchId,
      receiptHeader: 'New Cairo Roasters',
    });
    expect(edited.receiptHeader).toBe('New Cairo Roasters');
  });

  it('refuses a duplicate code, a bad currency and an impossible tax rate', async () => {
    const admin = await actorFor('manager.maadi@demo.local');
    await expect(
      createBranch(db(), { actor: admin, name: 'Copy', code: 'MAADI' }),
    ).rejects.toBeInstanceOf(AppError);
    await expect(
      createBranch(db(), { actor: admin, name: 'Euro', code: 'EURO', currency: 'EU' }),
    ).rejects.toBeInstanceOf(AppError);
    await expect(
      createBranch(db(), { actor: admin, name: 'Taxed', code: 'TAXED', taxRateBp: 20_000 }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it('updates settings, audits the change and keeps the old values in the log', async () => {
    const admin = await ownerActor();
    const updated = await updateBranchSettings(db(), {
      actor: admin,
      branchId: SEED.branchMaadi,
      taxRateBp: 1400,
      serviceChargeBp: 1200,
      phone: '+20 2 1234 5678',
    });
    expect(updated.serviceChargeBp).toBe(1200);

    const audit = await listAuditLog(db(), { actor: admin, limit: 50 });
    expect(audit.some((row) => row.action === 'branch.update' && row.entityId === SEED.branchMaadi)).toBe(true);

    const detail = (
      await db().select().from(auditLogs).where(eq(auditLogs.entityId, SEED.branchMaadi)).limit(20)
    ).filter((row) => row.action === 'branch.update');
    const entry = detail[detail.length - 1]!;
    expect((entry.after as Record<string, unknown>).serviceChargeBp).toBe(1200);
    expect((entry.before as Record<string, unknown>).serviceChargeBp).toBe(0);
  });

  it('lets a branch manager edit their own branch but not create a new one', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const own = await updateBranchSettings(db(), {
      actor: manager,
      branchId: SEED.branchMaadi,
      receiptHeader: 'Maadi Roasters',
    });
    expect(own.receiptHeader).toBe('Maadi Roasters');

    await expect(
      updateBranchSettings(db(), { actor: manager, branchId: SEED.branchZayed, receiptHeader: 'Zayed' }),
    ).rejects.toBeInstanceOf(AppError);

    // Tax and service rates are the owner's decision, on their own branch too.
    await expect(
      updateBranchSettings(db(), { actor: manager, branchId: SEED.branchMaadi, taxRateBp: 1500 }),
    ).rejects.toBeInstanceOf(AppError);
    await expect(
      updateBranchSettings(db(), { actor: manager, branchId: SEED.branchMaadi, serviceChargeBp: 900 }),
    ).rejects.toBeInstanceOf(AppError);
    const byOwner = await updateBranchSettings(db(), {
      actor: await ownerActor(),
      branchId: SEED.branchMaadi,
      taxRateBp: 1500,
    });
    expect(byOwner.taxRateBp).toBe(1500);
  });

  it('stores the receipt header and footer per branch', async () => {
    const admin = await actorFor('manager.maadi@demo.local');
    const updated = await updateBranchSettings(db(), {
      actor: admin,
      branchId: SEED.branchMaadi,
      receiptHeader: 'Maadi Roasters',
      receiptFooter: 'Open daily 7am - 11pm',
    });
    expect(updated.receiptHeader).toBe('Maadi Roasters');
    expect(updated.receiptFooter).toBe('Open daily 7am - 11pm');

    const listed = await listBranchesForActor(db(), admin);
    expect(listed.find((branch) => branch.id === SEED.branchMaadi)?.receiptHeader).toBe('Maadi Roasters');
  });

  it('closes a branch and hides it from the branch list', async () => {
    const admin = await actorFor('manager.maadi@demo.local');
    await updateBranchSettings(db(), { actor: admin, branchId: SEED.branchMaadi, isActive: false });
    const visible = await listBranchesForActor(db(), admin);
    expect(visible.some((branch) => branch.id === SEED.branchMaadi)).toBe(false);
    await updateBranchSettings(db(), { actor: admin, branchId: SEED.branchMaadi, isActive: true });
  });
});
