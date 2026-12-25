import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPoller } from '@/lib/polling';

describe('adaptive poller', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('passes the cursor forward and only reports pages with items', async () => {
    const pages = [
      { items: ['a'], cursor: 'c1' },
      { items: [], cursor: 'c2' },
    ];
    const seen: string[] = [];
    const cursors: (string | null)[] = [];
    const poller = createPoller<string>({
      baseIntervalMs: 1000,
      fetchPage: async (cursor) => {
        cursors.push(cursor);
        return pages.shift() ?? { items: [], cursor };
      },
      onPage: (items) => seen.push(...items),
    });

    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1000);

    expect(seen).toEqual(['a']);
    expect(cursors).toEqual([null, 'c1']);
    poller.stop();
  });

  it('backs off on failure and recovers to the base interval', async () => {
    let attempts = 0;
    const poller = createPoller<string>({
      baseIntervalMs: 1000,
      maxIntervalMs: 8000,
      fetchPage: async () => {
        attempts += 1;
        if (attempts <= 2) throw new Error('offline');
        return { items: [], cursor: 'ok' };
      },
      onPage: () => undefined,
      onError: () => undefined,
    });

    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(2000); // 1st failure doubles to 2s
    expect(attempts).toBe(2);
    await vi.advanceTimersByTimeAsync(4000); // 2nd failure doubles to 4s
    expect(attempts).toBe(3);
    await vi.advanceTimersByTimeAsync(1000); // success resets to base
    expect(attempts).toBe(4);
    poller.stop();
  });

  it('waits the maximum interval while the tab is hidden', async () => {
    let attempts = 0;
    const poller = createPoller<string>({
      baseIntervalMs: 1000,
      maxIntervalMs: 5000,
      isHidden: () => true,
      fetchPage: async () => {
        attempts += 1;
        return { items: [], cursor: null };
      },
      onPage: () => undefined,
    });

    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(attempts).toBe(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(attempts).toBe(0);
    poller.stop();
  });

  it('stops polling after stop()', async () => {
    let attempts = 0;
    const poller = createPoller<string>({
      baseIntervalMs: 1000,
      fetchPage: async () => {
        attempts += 1;
        return { items: [], cursor: null };
      },
      onPage: () => undefined,
    });

    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(attempts).toBe(1);
    poller.stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(attempts).toBe(1);
  });
});
