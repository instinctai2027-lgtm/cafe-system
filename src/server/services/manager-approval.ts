import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { getDb, type Db } from '@/db';
import { roles, userBranches, userRoles, users } from '@/db/schema';
import { verifySecret } from '@/server/auth/password';
import { errors } from '@/server/errors';
import { enforceRateLimit } from '@/server/http/rate-limit';

/**
 * Manager approval by PIN.
 *
 * The PIN is checked against the hash of a user who actually holds a manager
 * role in the branch that owns the order. The owner of the business counts: they
 * are the person a manager calls when the manager is the one who needs approving,
 * and an owner who cannot sign for a refund is an owner locked out of their own
 * shop. A waiter or a cashier with a PIN of their own still cannot approve
 * anything - the role is checked, not just the number.
 *
 * The PIN is never logged, never returned, and never compared in application code
 * against a stored plaintext.
 *
 * A four-to-six digit PIN is only a few thousand guesses, so the check is
 * counted per branch and window before any hash is compared: 20 attempts per
 * fifteen minutes is far more than a real shift needs and turns walking the
 * space into a multi-day job that the audit trail would show anyway. The count
 * uses its own connection on purpose - callers run inside the order's
 * transaction, and a counter that rolled back with a failed attempt would count
 * nothing at all.
 */
const PIN_LIMIT = { limit: 20, windowSeconds: 15 * 60 } as const;

/**
 * The roles whose PIN can approve money leaving, a discount, or a finished
 * ticket going back on the board.
 *
 * The owner is included on purpose and nobody below a manager is: approval is a
 * responsibility, not a convenience, and widening it to every staff member would
 * make the PIN a formality.
 */
const APPROVER_ROLES = ['OWNER', 'BRANCH_MANAGER'] as const;

export async function verifyManagerPin(
  db: Db,
  params: { tenantId: string; branchId: string; pin: string },
): Promise<{ managerUserId: string; managerName: string }> {
  await enforceRateLimit(
    `pin:${params.tenantId}:${params.branchId}`,
    PIN_LIMIT,
    getDb(),
  );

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
        inArray(roles.code, APPROVER_ROLES),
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
