import { errors } from '@/server/errors';

/**
 * Read retries for a cafe on mobile data.
 *
 * A dropped connection to Postgres is not a bug in the request: the same read
 * succeeds a moment later. Reads are safe to repeat, so they get a bounded
 * retry with full jitter. Writes never go through this function - a retried
 * write is how you get two orders for one tap, and the write paths already have
 * their own idempotency keys where repetition is expected.
 *
 * When the retries are exhausted the caller gets `DATABASE_UNAVAILABLE`: HTTP
 * 503, `retryable: true`, so the polling screens back off and the waiter sees
 * "try again in a moment" instead of a 500.
 */

const TRANSIENT_CODES = new Set([
  '08000', // connection_exception
  '08001', // sqlclient_unable_to_establish_sqlconnection
  '08003', // connection_does_not_exist
  '08004', // sqlserver_rejected_establishment_of_sqlconnection
  '08006', // connection_failure
  '08007', // transaction_resolution_unknown
  '53300', // too_many_connections
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
]);

const TRANSIENT_MESSAGE =
  /connection terminated|connection error|connection refused|socket hang up|server closed the connection|connection timeout|timeout expired|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN/i;

export function isTransientDbError(error: unknown): boolean {
  // Drizzle wraps the driver error, so the real code lives on the cause chain.
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && TRANSIENT_CODES.has(code)) return true;
    const message = current instanceof Error ? current.message : String(current);
    if (TRANSIENT_MESSAGE.test(message)) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

export interface ReadRetryOptions {
  /** Total attempts, including the first. */
  readonly attempts?: number;
  readonly baseDelayMs?: number;
  readonly maxDelayMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly random?: () => number;
  readonly onRetry?: (info: { attempt: number; delayMs: number; error: unknown }) => void;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function withReadRetry<T>(run: () => Promise<T>, options: ReadRetryOptions = {}): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? 3);
  const baseDelayMs = options.baseDelayMs ?? 150;
  const maxDelayMs = options.maxDelayMs ?? 2_000;
  const sleep = options.sleep ?? defaultSleep;
  const random = options.random ?? Math.random;

  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      lastError = error;
      if (attempt === attempts || !isTransientDbError(error)) break;
      // Full jitter: a whole branch reconnecting at once must not sync up.
      const ceiling = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
      const delayMs = Math.round(random() * ceiling);
      options.onRetry?.({ attempt, delayMs, error });
      await sleep(delayMs);
    }
  }

  if (isTransientDbError(lastError)) throw errors.databaseUnavailable(lastError);
  throw lastError;
}
