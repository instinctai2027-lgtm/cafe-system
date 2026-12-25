import { and, eq, isNotNull } from 'drizzle-orm';
import type { Db } from '@/db';
import { roles, userBranches, userRoles, users } from '@/db/schema';
import { verifySecret } from '@/server/auth/password';
import { errors } from '@/server/errors';

/**
 * Manager approval by PIN.
 *
 * The PIN is checked against the hash of a user who actually holds a manager
 * role in the branch that owns the order. It is never logged, never returned,
 * and never compared in application code against a stored plaintext.
 */
export async function verifyManagerPin(
  db: Db,
  params: { tenantId: string; branchId: string; pin: string },
): Promise<{ managerUserId: string; managerName: string }> {
  const candidates = await db
    .select({
      id: users.id,
      fullName: users.fullName,
      pinHash: users.pinHash,
    })
    .from(users)
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .innerJoin(userBranches, eq(userBranches.userId, users.id))
    .where(
      and(
        eq(users.tenantId, params.tenantId),
        eq(users.isActive, true),
        isNotNull(users.pinHash),
        eq(roles.code, 'BRANCH_MANAGER'),
        eq(userBranches.branchId, params.branchId),
      ),
    );

  for (const candidate of candidates) {
    if (!candidate.pinHash) continue;
    if (await verifySecret(params.pin, candidate.pinHash)) {
      return { managerUserId: candidate.id, managerName: candidate.fullName };
    }
  }

  throw errors.managerApprovalRequired('That manager PIN is not valid for this branch.');
}
