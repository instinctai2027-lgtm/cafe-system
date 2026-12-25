/**
 * Adaptive polling for the operational screens (KDS, POS, floor view).
 *
 * Polling is the default live-update mechanism because it works on every
 * serverless host with no extra infrastructure. Three behaviours keep it cheap:
 * incremental cursors so a poll only transfers what changed, exponential
 * backoff when the network or the server misbehaves, and a pause while the tab
 * is hidden (a tablet in a pocket should not poll).
 */

export interface PollerOptions<T> {
  fetchPage: (cursor: string | null) => Promise<{ items: T[]; cursor: string | null }>;
  onPage: (items: T[], cursor: string | null) => void;
  onError?: (error: unknown) => void;
  baseIntervalMs?: number;
  maxIntervalMs?: number;
  isHidden?: () => boolean;
}

export interface Poller {
  start(): void;
  stop(): void;
  pollNow(): Promise<void>;
}

export function createPoller<T>(options: PollerOptions<T>): Poller {
  const baseIntervalMs = options.baseIntervalMs ?? 5_000;
  const maxIntervalMs = options.maxIntervalMs ?? 60_000;
  const isHidden = options.isHidden ?? (() => false);

  let cursor: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let stopped = false;
  let failures = 0;

  function schedule(delayMs: number) {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      void pollNow();
    }, delayMs);
  }

  async function pollNow(): Promise<void> {
    if (running || stopped) return;
    if (isHidden()) {
      schedule(maxIntervalMs);
      return;
    }
    running = true;
    try {
      const page = await options.fetchPage(cursor);
      cursor = page.cursor ?? cursor;
      failures = 0;
      if (page.items.length > 0) {
        options.onPage(page.items, cursor);
      }
      running = false;
      schedule(baseIntervalMs);
    } catch (error) {
      running = false;
      failures += 1;
      options.onError?.(error);
      schedule(Math.min(baseIntervalMs * 2 ** failures, maxIntervalMs));
    }
  }

  return {
    start() {
      stopped = false;
      void pollNow();
    },
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
    pollNow,
  };
}
