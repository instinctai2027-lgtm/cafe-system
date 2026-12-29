import { sql } from 'drizzle-orm';
import { createDbHandle, type Database } from '@/db';
import { seedDemoData, type SeedSummary } from '@/db/seed-data';
import {
  branches,
  inventoryItems,
  orders,
  rateLimits,
  roles,
  shifts,
  userBranches,
  userRoles,
  users,
} from '@/db/schema';
import { and, eq } from 'drizzle-orm';
import { SEED } from '@/db/seed-data';
import { loadEnvFiles } from '@/lib/load-env';
import { seedChoices } from './choices';
import type { SessionActor } from '@/server/auth/session';
import type { RoleCode } from '@/server/auth/permissions';

loadEnvFiles();

let handle: ReturnType<typeof createDbHandle> | null = null;

export function db(): Database {
  if (!handle) {
    const url = process.env.TEST_DATABASE_URL;
    if (!url) throw new Error('TEST_DATABASE_URL is not set');
    handle = createDbHandle(url);
  }
  return handle.db;
}

export async function seed(): Promise<SeedSummary> {
  // Rate-limit counters are per bucket and survive a reseed, so clear them: one
  // file's PIN attempts must not decide whether another file is throttled.
  await db().delete(rateLimits);
  const summary = await seedDemoData(db());
  await seedChoices(db());
  return summary;
}

/**
 * Opens the cashier's drawer, the way the till does before the first sale.
 *
 * Cash can no longer be taken without an open shift - money in no drawer is
 * money missing from the Z report - so a test that sells for cash opens one
 * first, exactly like a real shift.
 */
export async function openDrawer(
  branchId: string = SEED.branchMaadi,
  email = 'cashier.maadi@demo.local',
  openingFloatMinor = 0,
): Promise<string> {
  const { openShift } = await import('@/server/services/shifts');
  const actor = await actorFor(email);
  const existing = await db()
    .select({ id: shifts.id })
    .from(shifts)
    .where(
      and(
        eq(shifts.branchId, branchId),
        eq(shifts.cashierUserId, actor.userId),
        eq(shifts.status, 'OPEN'),
      ),
    )
    .limit(1);
  if (existing[0]) return existing[0].id;
  const shift = await openShift(db(), { actor, input: { branchId, openingFloatMinor } });
  return shift.id;
}

export async function closeDb(): Promise<void> {
  if (handle) {
    await handle.close();
    handle = null;
  }
}

/** Builds the same actor shape a signed-in request would resolve. */
export async function actorFor(email: string): Promise<SessionActor> {
  const database = db();
  const userRows = await database.select().from(users).where(sql`lower(${users.email}) = ${email.toLowerCase()}`).limit(1);
  const user = userRows[0];
  if (!user) throw new Error(`No user ${email}`);

  const roleRows = await database
    .select({ code: roles.code, branchId: userRoles.branchId })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(eq(userRoles.userId, user.id));

  const branchRows = await database
    .select({ branchId: userBranches.branchId })
    .from(userBranches)
    .where(eq(userBranches.userId, user.id));

  return {
    sessionId: `test-session-${user.id}`,
    userId: user.id,
    tenantId: user.tenantId,
    isPlatformAdmin: user.isPlatformAdmin,
    email: user.email,
    fullName: user.fullName,
    roles: roleRows.map((row) => ({ code: row.code as RoleCode, branchId: row.branchId })),
    branchIds: branchRows.map((row) => row.branchId),
    mustChangePassword: false,
    expiresAt: new Date(Date.now() + 3_600_000),
  };
}

export async function stockMilli(inventoryItemId: string): Promise<number> {
  const rows = await db()
    .select({ quantity: inventoryItems.quantityMilli })
    .from(inventoryItems)
    .where(eq(inventoryItems.id, inventoryItemId));
  return rows[0]?.quantity ?? -1;
}

export async function setStockMilli(inventoryItemId: string, quantity: number): Promise<void> {
  await db().update(inventoryItems).set({ quantityMilli: quantity }).where(eq(inventoryItems.id, inventoryItemId));
}

export async function orderCount(): Promise<number> {
  const rows = await db().select({ count: sql<number>`count(*)::int` }).from(orders);
  return rows[0]?.count ?? 0;
}

export async function branchCurrency(branchId: string): Promise<string> {
  const rows = await db().select({ currency: branches.currency }).from(branches).where(eq(branches.id, branchId));
  return rows[0]?.currency ?? 'EGP';
}
