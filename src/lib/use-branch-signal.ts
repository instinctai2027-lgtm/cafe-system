'use client';

import { useEffect, useRef } from 'react';

/**
 * The branch's live change signal.
 *
 * The server holds one stream per branch and sends a bare "something changed"
 * pointer, never order data: whoever receives it re-reads the page through the
 * normal, permission-checked route. That keeps the stream from becoming a side
 * door to orders, and it means a station that missed a few seconds - a lid
 * closed on the tablet, a dropped wifi bar - is never out of date, because it
 * re-reads a full snapshot instead of applying a delta it may have half missed.
 *
 * Three triggers, all of them a full re-read:
 *   - the stream says the branch changed;
 *   - the tab becomes visible again (a background tab is a paused tab);
 *   - the browser comes back online.
 *
 * The stream closes itself every 25 seconds and EventSource reconnects, so no
 * long request is held open.
 */
export function useBranchSignal(
  branchId: string | null,
  onChange: () => void,
  options: { enabled?: boolean } = {},
): void {
  const handler = useRef(onChange);
  handler.current = onChange;
  const enabled = options.enabled ?? true;

  useEffect(() => {
    if (!enabled || !branchId) return;

    let closed = false;
    let source: EventSource | null = null;
    let lastRun = 0;
    let pending: ReturnType<typeof setTimeout> | null = null;

    // Several signals can land within a second (an order and its payment). One
    // re-read per burst is enough, and it keeps a station's own writes from
    // turning into a read storm.
    const trigger = () => {
      if (closed || pending) return;
      const sinceLast = Date.now() - lastRun;
      pending = setTimeout(
        () => {
          pending = null;
          lastRun = Date.now();
          handler.current();
        },
        sinceLast > 500 ? 0 : 400,
      );
    };

    const connect = () => {
      if (closed) return;
      source = new EventSource(`/api/events?branch=${encodeURIComponent(branchId)}`);
      source.addEventListener('orders', trigger);
      source.addEventListener('ready', () => {
        // A fresh stream after a gap may have missed changes: read once.
        trigger();
      });
    };

    connect();

    const onVisible = () => {
      if (document.visibilityState === 'visible') trigger();
    };
    const onOnline = () => trigger();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);

    return () => {
      closed = true;
      if (pending) clearTimeout(pending);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
      source?.close();
    };
  }, [branchId, enabled]);
}
