/**
 * Prune old audit entries for one tenant.
 *
 *   npx tsx scripts/prune-audit.ts manager.maadi@demo.local 365
 *
 * Runs as a real user with `admin:manage` rather than a synthetic system actor:
 * retention is a decision someone owns, and the prune writes its own audit entry
 * naming that person. Wire it to a monthly cron with a service account.
 */
import { eq, sql } from 'drizzle-orm';
import { getDb, getDbHandle } from '@/db';
import { roles, userBranches, userRoles, users } from '@/db/schema';
import { pruneAuditLogs } from '@/server/services/audit-read';
import type { SessionActor } from '@/server/auth/session';

async function actorFor(email: string): Promise<SessionActor> {
  const db = getDb();
  const user = (await db.select().from(users).where(sql`lower(${users.email}) = ${email.toLowerCase()}`).limit(1))[0];
  if (!user) throw new Error(`No user ${email}`);
  const roleRows = await db
    .select({ code: roles.code, branchId: userRoles.branchId })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(eq(userRoles.userId, user.id));
  const branchRows = await db
    .select({ branchId: userBranches.branchId })
    .from(userBranches)
    .where(eq(userBranches.userId, user.id));
  return {
    sessionId: 'cli',
    userId: user.id,
    tenantId: user.tenantId,
    isPlatformAdmin: user.isPlatformAdmin,
    email: user.email,
    fullName: user.fullName,
    roles: roleRows.map((row) => ({ code: row.code as never, branchId: row.branchId })),
    branchIds: branchRows.map((row) => row.branchId),
    mustChangePassword: false,
    expiresAt: new Date(Date.now() + 60_000),
  };
}

async function main(): Promise<void> {
  const email = process.argv[2];
  const days = Number.parseInt(process.argv[3] ?? '365', 10);
  if (!email) throw new Error('Usage: prune-audit.ts <admin email> [days]');

  const actor = await actorFor(email);
  const result = await pruneAuditLogs(getDb(), { actor, olderThanDays: days });
  console.log(JSON.stringify({ tenant: actor.tenantId, olderThanDays: days, deleted: result.deleted }));
  await getDbHandle().close();
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
