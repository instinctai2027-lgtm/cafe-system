import { and, eq, gt, isNotNull, or, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { loginAttempts } from '@/db/schema';
import { errors } from '@/server/errors';

/**
 * Sign-in throttling.
 *
 * Ten failures in fifteen minutes for the same email or the same IP address is
 * enough to make guessing a password pointless without locking a busy waiter
 * out for the rest of a shift. The counter is a database table, not process
 * memory, because a serverless deployment has no stable process to count in.
 */
const WINDOW_MINUTES = 15;
const MAX_FAILURES = 10;

export async function assertLoginAllowed(db: Db, params: { email: string; ip: string | null }): Promise<void> {
  const since = new Date(Date.now() - WINDOW_MINUTES * 60_000);
  const rows = await db
    .select({ failures: sql<number>`count(*)::int` })
    .from(loginAttempts)
    .where(
      and(
        eq(loginAttempts.succeeded, false),
        gt(loginAttempts.createdAt, since),
        or(
          eq(loginAttempts.email, params.email.toLowerCase()),
          params.ip ? and(isNotNull(loginAttempts.ip), eq(loginAttempts.ip, params.ip)) : undefined,
        ),
      ),
    );
  const failures = rows[0]?.failures ?? 0;
  if (failures >= MAX_FAILURES) {
    throw errors.conflict('Too many failed sign-in attempts. Wait a few minutes and try again.', [
      { field: 'password', message: 'Temporarily blocked', retryAfterMinutes: WINDOW_MINUTES },
    ]);
  }
}

export async function recordLoginAttempt(
  db: Db,
  params: { email: string; ip: string | null; succeeded: boolean },
): Promise<void> {
  await db.insert(loginAttempts).values({
    email: params.email.toLowerCase(),
    ip: params.ip,
    succeeded: params.succeeded,
  });
}
