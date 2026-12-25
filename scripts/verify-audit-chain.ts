/**
 * Verify a tenant's audit chain and print where it breaks.
 *
 *   npx tsx scripts/verify-audit-chain.ts manager.maadi@demo.local
 *
 * Exits 0 when the chain is intact and 1 when it is not, so a cron job or a CI
 * step can watch it.
 */
import { getDb, getDbHandle } from '@/db';
import { loadEnvFiles } from '@/lib/load-env';
import { verifyAuditChain } from '@/server/services/audit-read';
import type { SessionActor } from '@/server/auth/session';
import { sql } from 'drizzle-orm';
import { roles, userBranches, userRoles, users } from '@/db/schema';
import { eq } from 'drizzle-orm';

async function actorFor(email: string): Promise<SessionActor> {
  const db = getDb();
  const user = (await db.select().from(users).where(sql`lower(${users.email}) = ${email.toLowerCase()}`).limit(1))[0];
  if (!user) throw new Error(`No user ${email}`);
  const roleRows = await db
    .select({ code: roles.code, branchId: userRoles.branchId })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(eq(userRoles.userId, user.id));
  const branchRows = await db.select({ branchId: userBranches.branchId }).from(userBranches).where(eq(userBranches.userId, user.id));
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
  // Runs from the project root, like every other script: pick up .env the same
  // way the app and the seed do, so the bare command in the README works.
  loadEnvFiles();
  const email = process.argv[2] ?? 'manager.maadi@demo.local';
  const actor = await actorFor(email);
  const result = await verifyAuditChain(getDb(), { actor });
  console.log(JSON.stringify({ tenant: actor.tenantId, checked: result.checked,
    legacyPrefix: result.legacyPrefix, ok: result.ok, brokenAtIndex: result.brokenAtIndex, brokenAtId: result.brokenAtId, reason: result.reason }, null, 2));
  await getDbHandle().close();
  process.exit(result.ok ? 0 : 1);
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
});
