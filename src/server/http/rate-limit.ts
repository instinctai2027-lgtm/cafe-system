import { and, lt, sql } from 'drizzle-orm';

import { getDb } from '@/db';
import { rateLimits } from '@/db/schema';
import { AppError } from '@/server/errors';

/**
 * Fixed-window rate limiting for the routes that have no session behind them.
 *
 * Why the database and not memory: the app runs as serverless functions, so a
 * counter in a module variable resets whenever an instance is recycled and
 * limits nothing. One row per bucket in Postgres survives that.
 *
 * Cost, deliberately kept small:
 *   - one statement per request (a single upsert on the primary key);
 *   - one row per bucket, reused when the window rolls over, so rows never
 *     accumulate with traffic;
 *   - a sweep that deletes rows untouched for an hour, and it only runs on the
 *     first hit of a window (when the upsert returns count = 1), not on every
 *     request;
 *   - only public and login routes call this. Staff screens poll every few
 *     seconds and must never write to the database just to be counted.
 */

export type RateLimitPolicy = {
  /** Requests allowed per window. */
  limit: number;
  /** Window length in seconds. */
  windowSeconds: number;
};

export const RATE_LIMITS = {
  /** A customer's phone or a kiosk placing orders for one table. */
  publicOrder: { limit: 10, windowSeconds: 60 },
  /** Menu reads from QR pages: generous, they are cheap and frequent. */
  publicMenu: { limit: 120, windowSeconds: 60 },
} as const satisfies Record<string, RateLimitPolicy>;

/** How long an untouched counter row is kept before the sweep removes it. */
const SWEEP_AFTER_MS = 60 * 60 * 1000;

/**
 * Count one hit against `bucket` and throw RATE_LIMITED (429) when the window
 * is already full. The increment happens first so a burst cannot slip past by
 * racing the check.
 */
export async function enforceRateLimit(
  bucket: string,
  policy: RateLimitPolicy,
  db = getDb(),
): Promise<void> {
  const windowMs = policy.windowSeconds * 1000;
  const windowStart = new Date(Math.floor(Date.now() / windowMs) * windowMs);

  const [row] = await db
    .insert(rateLimits)
    .values({ bucket, windowStart, count: 1 })
    .onConflictDoUpdate({
      target: rateLimits.bucket,
      set: {
        count: sql`case when ${rateLimits.windowStart} = ${windowStart} then ${rateLimits.count} + 1 else 1 end`,
        windowStart: sql`${windowStart}`,
      },
    })
    .returning({ count: rateLimits.count });

  const count = row?.count ?? 1;

  if (count === 1) {
    // First hit of a window for this bucket: the cheap moment to clear old rows.
    await db
      .delete(rateLimits)
      .where(and(lt(rateLimits.windowStart, new Date(Date.now() - SWEEP_AFTER_MS))));
  }

  if (count > policy.limit) {
    throw new AppError('RATE_LIMITED', 'Too many requests. Please wait a moment and try again.', {
      retryable: true,
      details: [{ field: 'rateLimit', message: `Limit ${policy.limit} per ${policy.windowSeconds}s` }],
    });
  }
}

/**
 * The key a public request is counted under.
 *
 * The IP is the coarse half; the QR or kiosk token is the precise half, so one
 * noisy table cannot spend the whole branch's budget and a shared cafe Wi-Fi
 * (one IP, many phones) still gets a per-table allowance.
 */
export function publicRateLimitBucket(
  scope: 'order' | 'menu',
  ip: string | null,
  token: string | null,
): string[] {
  const buckets: string[] = [];
  if (ip) buckets.push(`${scope}:ip:${ip}`);
  if (token) buckets.push(`${scope}:token:${token.slice(0, 24)}`);
  if (buckets.length === 0) buckets.push(`${scope}:anonymous`);
  return buckets;
}
