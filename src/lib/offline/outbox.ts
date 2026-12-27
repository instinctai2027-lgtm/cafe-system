import type { FlushReport, OutboxEntry, OutboxStorage, SendOutcome } from './types';

/**
 * Framework-agnostic outbox engine.
 *
 * A waiter's tablet can lose connectivity at any moment, so every order is
 * written to durable local storage *before* the first network attempt, with an
 * idempotency key generated at that moment. Retries reuse the same key, which
 * is what makes a retry safe: the server returns the original order instead of
 * creating a second one.
 *
 * The engine is deliberately free of React and of the DOM. The IndexedDB
 * storage adapter is injected, which also makes the retry logic unit-testable
 * with an in-memory store.
 */

export const DEFAULT_MAX_ATTEMPTS = 8;
export const DEFAULT_BASE_DELAY_MS = 2_000;
export const DEFAULT_MAX_DELAY_MS = 5 * 60_000;

export interface OutboxOptions {
  storage: OutboxStorage;
  send: (entry: OutboxEntry) => Promise<SendOutcome>;
  now?: () => number;
  newKey?: () => string;
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
}

export interface Outbox {
  enqueue(endpoint: string, payload: unknown): Promise<OutboxEntry>;
  flush(limit?: number): Promise<FlushReport>;
  pendingCount(): Promise<number>;
  counts(): Promise<{ pending: number; needsReview: number; failed: number }>;
  discardUnsent(): Promise<number>;
}

/** Errors that a human has to resolve before the request can ever succeed. */
const NEEDS_REVIEW_CODES = new Set([
  'PRICE_CHANGED',
  'PRODUCT_UNAVAILABLE',
  'MODIFIER_INVALID',
  'INSUFFICIENT_STOCK',
  'VALIDATION_ERROR',
  'IDEMPOTENCY_KEY_REUSED',
  'INVALID_TRANSITION',
]);

/** Errors that mean "try again later" even though the server answered. */
const RETRYABLE_CODES = new Set([
  'CONFLICT',
  'VERSION_CONFLICT',
  'RATE_LIMITED',
  'INTERNAL',
  'UNAUTHENTICATED',
]);

export function createOutbox(options: OutboxOptions): Outbox {
  const now = options.now ?? (() => Date.now());
  const newKey = options.newKey ?? defaultKey;
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;

  function backoff(attempts: number): number {
    const exponential = baseDelayMs * 2 ** Math.max(0, attempts - 1);
    return Math.min(exponential, maxDelayMs);
  }

  return {
    async enqueue(endpoint, payload) {
      const timestamp = now();
      const entry: OutboxEntry = {
        id: newKey(),
        idempotencyKey: newKey(),
        endpoint,
        payload,
        status: 'pending',
        attempts: 0,
        nextAttemptAt: timestamp,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      await options.storage.put(entry);
      return entry;
    },

    async flush(limit = 20) {
      const report: FlushReport = { sent: 0, retrying: 0, needsReview: 0, failed: 0 };
      const ready = await options.storage.listReady(now(), limit);
      for (const entry of ready) {
        await options.storage.update(entry.id, { status: 'sending', updatedAt: now() });
        let outcome: SendOutcome;
        try {
          outcome = await options.send(entry);
        } catch (error) {
          outcome = {
            ok: false,
            networkFailure: true,
            errorMessage: error instanceof Error ? error.message : String(error),
          };
        }
        if (outcome.ok) {
          await options.storage.update(entry.id, {
            status: 'sent',
            attempts: entry.attempts + 1,
            updatedAt: now(),
          });
          report.sent += 1;
          continue;
        }
        const attempts = entry.attempts + 1;
        const code = outcome.errorCode;
        const needsReview = code !== undefined && NEEDS_REVIEW_CODES.has(code);
        const retryable =
          outcome.networkFailure === true || code === undefined || RETRYABLE_CODES.has(code);
        const exhausted = attempts >= maxAttempts;

        if (needsReview) {
          await options.storage.update(entry.id, {
            status: 'needs_review',
            attempts,
            lastErrorCode: code,
            lastErrorMessage: outcome.errorMessage,
            updatedAt: now(),
          });
          report.needsReview += 1;
        } else if (!retryable || exhausted) {
          await options.storage.update(entry.id, {
            status: 'failed',
            attempts,
            lastErrorCode: code,
            lastErrorMessage: outcome.errorMessage,
            updatedAt: now(),
          });
          report.failed += 1;
        } else {
          await options.storage.update(entry.id, {
            status: 'pending',
            attempts,
            nextAttemptAt: now() + backoff(attempts),
            lastErrorCode: code,
            lastErrorMessage: outcome.errorMessage,
            updatedAt: now(),
          });
          report.retrying += 1;
        }
      }
      return report;
    },

    async pendingCount() {
      const all = await options.storage.listAll();
      return all.filter((entry) => entry.status === 'pending' || entry.status === 'sending').length;
    },

    async counts() {
      const all = await options.storage.listAll();
      return {
        pending: all.filter((entry) => entry.status === 'pending' || entry.status === 'sending').length,
        needsReview: all.filter((entry) => entry.status === 'needs_review').length,
        failed: all.filter((entry) => entry.status === 'failed').length,
      };
    },

    /**
     * Drops the orders the server refused. They are not in the kitchen and they
     * are never retried, so the only thing keeping them is the record of the
     * refusal - which is why a person has to clear them by hand.
     */
    async discardUnsent() {
      const all = await options.storage.listAll();
      const unsent = all.filter((entry) => entry.status === 'needs_review' || entry.status === 'failed');
      for (const entry of unsent) await options.storage.delete(entry.id);
      return unsent.length;
    },
  };
}

function defaultKey(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID();
  }
  throw new Error('No secure random source available for idempotency keys');
}
