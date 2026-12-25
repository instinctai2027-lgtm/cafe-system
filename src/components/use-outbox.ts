'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createOutbox, type Outbox } from '@/lib/offline/outbox';
import { createIndexedDbOutboxStorage, createMemoryOutboxStorage } from '@/lib/offline/indexeddb-storage';
import type { OutboxEntry } from '@/lib/offline/types';

/**
 * The tablet's offline queue.
 *
 * Every order is written to IndexedDB *before* the first network attempt, with
 * its idempotency key generated at that moment, and only then sent. A dropped
 * connection therefore costs nothing: the entry stays queued and the same key
 * is retried until the server accepts it. Submitting goes through this queue
 * even when the tablet is online - one code path, no "sometimes durable".
 */

export type SubmitOutcome =
  | { status: 'sent'; orderNumber: number | null }
  | { status: 'queued' }
  | { status: 'review'; message: string; code?: string }
  | { status: 'failed'; message: string; code?: string };

interface OrderResponse {
  order: { orderNumber: number };
  replayed: boolean;
}

export function useOutbox() {
  // The component is also rendered on the server (React renders client
  // components once during SSR), where IndexedDB does not exist. The server
  // pass only produces markup and never submits, so it gets an in-memory queue;
  // the browser gets the durable one.
  const storage = useMemo(
    () => (typeof indexedDB === 'undefined' ? createMemoryOutboxStorage() : createIndexedDbOutboxStorage()),
    [],
  );
  const outboxRef = useRef<Outbox | null>(null);
  const [pending, setPending] = useState(0);
  const [unsent, setUnsent] = useState(0);
  const [lastError, setLastError] = useState<string | null>(null);

  if (!outboxRef.current) {
    outboxRef.current = createOutbox({
      storage,
      send: async (entry: OutboxEntry) => {
        try {
          const response = await fetch(entry.endpoint, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'idempotency-key': entry.idempotencyKey,
            },
            body: JSON.stringify(entry.payload),
            credentials: 'same-origin',
          });
          const body = (await response.json().catch(() => null)) as
            | { ok: true; data: OrderResponse }
            | { ok: false; error: { code: string; message: string } }
            | null;
          if (response.ok && body && body.ok) {
            return { ok: true as const, status: response.status, body: body.data };
          }
          return {
            ok: false as const,
            status: response.status,
            errorCode: body && !body.ok ? body.error.code : undefined,
            errorMessage: body && !body.ok ? body.error.message : `Request failed (${response.status})`,
          };
        } catch (error) {
          return {
            ok: false as const,
            networkFailure: true,
            errorMessage: error instanceof Error ? error.message : 'Network unavailable',
          };
        }
      },
    });
  }

  const refresh = useCallback(async () => {
    const counts = await outboxRef.current!.counts();
    setPending(counts.pending);
    setUnsent(counts.needsReview + counts.failed);
  }, []);

  const flush = useCallback(async () => {
    await outboxRef.current!.flush();
    await refresh();
  }, [refresh]);

  useEffect(() => {
    void refresh();
    void flush();
    const interval = setInterval(() => {
      if (typeof navigator === 'undefined' || navigator.onLine) void flush();
    }, 15_000);
    const onOnline = () => void flush();
    window.addEventListener('online', onOnline);
    return () => {
      clearInterval(interval);
      window.removeEventListener('online', onOnline);
    };
  }, [flush, refresh]);

  const submit = useCallback(
    async (endpoint: string, payload: unknown): Promise<SubmitOutcome> => {
      const entry = await outboxRef.current!.enqueue(endpoint, payload);
      await outboxRef.current!.flush();
      await refresh();
      const after = await storage.get(entry.id);
      if (!after || after.status === 'sent') {
        const sent = after?.status === 'sent';
        return { status: 'sent', orderNumber: null };
      }
      if (after.status === 'pending' || after.status === 'sending') {
        return { status: 'queued' };
      }
      const message = after.lastErrorMessage ?? 'The order was not accepted.';
      setLastError(message);
      return {
        status: after.status === 'needs_review' ? 'review' : 'failed',
        message,
        code: after.lastErrorCode,
      };
    },
    [refresh, storage],
  );

  /** Clears the orders the server refused, once the waiter has dealt with them. */
  const discardUnsent = useCallback(async () => {
    await outboxRef.current!.discardUnsent();
    setLastError(null);
    await refresh();
  }, [refresh]);

  return { submit, flush, pending, unsent, lastError, discardUnsent, clearError: () => setLastError(null) };
}
