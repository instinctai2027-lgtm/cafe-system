import { describe, expect, it } from 'vitest';
import { createOutbox } from '@/lib/offline/outbox';
import { createMemoryOutboxStorage } from '@/lib/offline/indexeddb-storage';
import type { SendOutcome } from '@/lib/offline/types';

function harness(outcomes: SendOutcome[]) {
  let now = 1_000_000;
  let index = 0;
  let counter = 0;
  const storage = createMemoryOutboxStorage();
  const outbox = createOutbox({
    storage,
    now: () => now,
    newKey: () => `key-${++counter}`,
    baseDelayMs: 1000,
    maxAttempts: 3,
    send: async () => outcomes[Math.min(index++, outcomes.length - 1)] as SendOutcome,
  });
  return {
    outbox,
    storage,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

describe('offline outbox', () => {
  it('keeps the same idempotency key across retries', async () => {
    const { outbox, storage, advance } = harness([
      { ok: false, networkFailure: true, errorMessage: 'offline' },
      { ok: false, networkFailure: true, errorMessage: 'offline' },
      { ok: true, status: 201 },
    ]);
    const entry = await outbox.enqueue('/api/orders', { items: [] });
    expect(entry.idempotencyKey).toBe(entry.idempotencyKey);

    await outbox.flush();
    advance(5_000);
    await outbox.flush();
    advance(5_000);
    await outbox.flush();

    const stored = await storage.get(entry.id);
    expect(stored?.status).toBe('sent');
    expect(stored?.idempotencyKey).toBe(entry.idempotencyKey);
    expect(stored?.attempts).toBe(3);
  });

  it('stops retrying an error a human has to fix', async () => {
    const { outbox, storage } = harness([{ ok: false, status: 409, errorCode: 'PRICE_CHANGED' }]);
    const entry = await outbox.enqueue('/api/orders', {});
    const report = await outbox.flush();
    expect(report.needsReview).toBe(1);
    expect((await storage.get(entry.id))?.status).toBe('needs_review');
  });

  it('retries a version conflict', async () => {
    const { outbox, storage } = harness([{ ok: false, status: 409, errorCode: 'VERSION_CONFLICT' }]);
    const entry = await outbox.enqueue('/api/orders', {});
    const report = await outbox.flush();
    expect(report.retrying).toBe(1);
    expect((await storage.get(entry.id))?.status).toBe('pending');
  });

  it('gives up after the attempt budget', async () => {
    const { outbox, storage, advance } = harness([{ ok: false, status: 500, errorCode: 'INTERNAL' }]);
    const entry = await outbox.enqueue('/api/orders', {});
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await outbox.flush();
      advance(10_000);
    }
    expect((await storage.get(entry.id))?.status).toBe('failed');
  });
});
