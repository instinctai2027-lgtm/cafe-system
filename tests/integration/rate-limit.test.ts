import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';

import { rateLimits } from '@/db/schema';
import { AppError } from '@/server/errors';
import { clientIp } from '@/server/http/api';
import {
  RATE_LIMITS,
  enforceRateLimit,
  publicRateLimitBucket,
} from '@/server/http/rate-limit';
import { closeDb, db } from '../helpers/db';

/**
 * Security mission, finding 1 and 2: the public routes had no limit at all and
 * the IP they would have been limited by was a client-supplied header.
 */

beforeAll(async () => {
  await db().delete(rateLimits);
});

afterAll(async () => {
  await db().delete(rateLimits);
  await closeDb();
});

beforeEach(async () => {
  await db().delete(rateLimits);
});

function request(headers: Record<string, string>): Request {
  return new Request('https://cafe.example/api/public/orders', { method: 'POST', headers });
}

describe('client address', () => {
  it('ignores a forged first x-forwarded-for entry and takes the proxy-appended hop', () => {
    expect(clientIp(request({ 'x-forwarded-for': '1.2.3.4, 203.0.113.9' }))).toBe('203.0.113.9');
  });

  it('prefers the platform header, which a client cannot overwrite', () => {
    expect(
      clientIp(
        request({
          'x-vercel-forwarded-for': '198.51.100.7',
          'x-forwarded-for': '1.2.3.4',
          'x-real-ip': '10.0.0.1',
        }),
      ),
    ).toBe('198.51.100.7');
  });

  it('falls back to x-real-ip, then to null when no header is present', () => {
    expect(clientIp(request({ 'x-real-ip': '198.51.100.8' }))).toBe('198.51.100.8');
    expect(clientIp(request({}))).toBeNull();
  });
});

describe('public rate limiting', () => {
  it('allows the limit and refuses the next request with RATE_LIMITED', async () => {
    const policy = { limit: 3, windowSeconds: 60 };

    for (let i = 0; i < 3; i += 1) {
      await enforceRateLimit('test:order:ip:198.51.100.1', policy, db());
    }

    await expect(enforceRateLimit('test:order:ip:198.51.100.1', policy, db())).rejects.toThrow(
      AppError,
    );

    try {
      await enforceRateLimit('test:order:ip:198.51.100.1', policy, db());
      throw new Error('expected a refusal');
    } catch (error) {
      expect((error as AppError).code).toBe('RATE_LIMITED');
      expect((error as AppError).status).toBe(429);
      expect((error as AppError).retryable).toBe(true);
    }
  });

  it('keeps one row per bucket, so counters do not accumulate with traffic', async () => {
    for (let i = 0; i < 25; i += 1) {
      await enforceRateLimit('test:order:ip:198.51.100.2', { limit: 1000, windowSeconds: 60 }, db());
    }

    const rows = await db().select().from(rateLimits).where(eq(rateLimits.bucket, 'test:order:ip:198.51.100.2'));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.count).toBe(25);
  });

  it('starts a fresh count when the window rolls over', async () => {
    const policy = { limit: 1, windowSeconds: 1 };

    await enforceRateLimit('test:window', policy, db());
    await expect(enforceRateLimit('test:window', policy, db())).rejects.toThrow(AppError);

    await new Promise((resolve) => setTimeout(resolve, 1100));

    await expect(enforceRateLimit('test:window', policy, db())).resolves.toBeUndefined();
  });

  it('counts a table separately from the IP, so a shared cafe Wi-Fi does not share one budget', () => {
    const buckets = publicRateLimitBucket('order', '198.51.100.3', 'qrtoken-abcdefghijklmnop');
    expect(buckets).toHaveLength(2);
    expect(buckets[0]).toBe('order:ip:198.51.100.3');
    expect(buckets[1]?.startsWith('order:token:qrtoken')).toBe(true);
  });

  it('still counts a request that carries no address at all', () => {
    expect(publicRateLimitBucket('menu', null, null)).toEqual(['menu:anonymous']);
  });

  it('keeps the public order limit small enough to protect the kitchen', () => {
    expect(RATE_LIMITS.publicOrder.limit).toBeLessThanOrEqual(20);
    expect(RATE_LIMITS.publicOrder.windowSeconds).toBe(60);
  });
});

describe('manager PIN attempts', () => {
  it('refuses further attempts for the branch once the window is spent', async () => {
    const { verifyManagerPin } = await import('@/server/services/manager-approval');
    const { SEED, DEMO_MANAGER_PIN } = await import('@/db/seed-data');

    // The branch bucket the service uses, filled to its limit.
    const bucket = `pin:${SEED.org}:${SEED.branchMaadi}`;
    for (let i = 0; i < 20; i += 1) {
      await enforceRateLimit(bucket, { limit: 20, windowSeconds: 900 }, db());
    }

    await expect(
      verifyManagerPin(db(), { tenantId: SEED.org, branchId: SEED.branchMaadi, pin: DEMO_MANAGER_PIN }),
    ).rejects.toThrow(AppError);

    try {
      await verifyManagerPin(db(), { tenantId: SEED.org, branchId: SEED.branchMaadi, pin: DEMO_MANAGER_PIN });
    } catch (error) {
      expect((error as AppError).code).toBe('RATE_LIMITED');
    }
  });
});
