import { describe, expect, it, vi } from 'vitest';
import { isTransientDbError, withReadRetry } from '@/db/retry';
import { AppError } from '@/server/errors';

const transient = Object.assign(new Error('Connection terminated unexpectedly'), { code: '08006' });

describe('read retries', () => {
  it('recognises transient connection failures and ignores domain errors', () => {
    expect(isTransientDbError(transient)).toBe(true);
    expect(isTransientDbError(Object.assign(new Error('nope'), { code: '23505' }))).toBe(false);
    expect(isTransientDbError(new AppError('NOT_FOUND', 'missing'))).toBe(false);
    expect(isTransientDbError(new Error('socket hang up'))).toBe(true);

    // Drizzle wraps the driver error; the real code is on the cause.
    const wrapped = new Error('Failed query: select 1');
    (wrapped as { cause?: unknown }).cause = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:5432'), {
      code: 'ECONNREFUSED',
    });
    expect(isTransientDbError(wrapped)).toBe(true);
  });

  it('returns the first successful result without sleeping', async () => {
    const sleep = vi.fn(async () => undefined);
    const run = vi.fn(async () => 'ok');
    await expect(withReadRetry(run, { sleep })).resolves.toBe('ok');
    expect(run).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('retries a transient failure and succeeds', async () => {
    const sleep = vi.fn(async (_ms: number) => undefined);
    let attempts = 0;
    const result = await withReadRetry(
      async () => {
        attempts += 1;
        if (attempts < 3) throw transient;
        return 'recovered';
      },
      { sleep, random: () => 1, baseDelayMs: 100 },
    );
    expect(result).toBe('recovered');
    expect(attempts).toBe(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep.mock.calls[0]![0]).toBe(100);
    expect(sleep.mock.calls[1]![0]).toBe(200);
  });

  it('applies full jitter, so the delay is not fixed', async () => {
    const delays: number[] = [];
    let attempts = 0;
    await withReadRetry(
      async () => {
        attempts += 1;
        if (attempts < 2) throw transient;
        return 'ok';
      },
      { random: () => 0.5, baseDelayMs: 400, sleep: async (ms) => void delays.push(ms) },
    );
    expect(delays).toEqual([200]);
  });

  it('does not retry a non-transient error', async () => {
    const run = vi.fn(async () => {
      throw new AppError('VALIDATION_ERROR', 'bad input');
    });
    await expect(withReadRetry(run, { sleep: async () => undefined })).rejects.toBeInstanceOf(AppError);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('reports DATABASE_UNAVAILABLE once the attempts are exhausted', async () => {
    const run = vi.fn(async () => {
      throw transient;
    });
    await expect(
      withReadRetry(run, { attempts: 3, sleep: async () => undefined, random: () => 1 }),
    ).rejects.toMatchObject({ code: 'DATABASE_UNAVAILABLE', status: 503, retryable: true });
    expect(run).toHaveBeenCalledTimes(3);
  });
});
