/**
 * Which orders a screen has not announced yet.
 *
 * The kitchen board and the till re-read their orders every few seconds, so the
 * same order passes through the screen many times. The alert belongs to the
 * first time only: this keeps the ids already announced, per screen and branch,
 * and the caller adds the new ones to that set.
 */

const STORAGE_PREFIX = 'cafe_alerts_seen';
const KEEP = 200;

function storageKey(scope: string): string {
  return `${STORAGE_PREFIX}:${scope}`;
}

export function loadAnnounced(scope: string): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(storageKey(scope));
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : []);
  } catch {
    return new Set();
  }
}

export function saveAnnounced(scope: string, ids: Set<string>): void {
  if (typeof window === 'undefined') return;
  try {
    const trimmed = [...ids].slice(-KEEP);
    window.localStorage.setItem(storageKey(scope), JSON.stringify(trimmed));
  } catch {
    // Storage full or refused: the alert still fires for this visit.
  }
}

/**
 * The orders that are new since the last look.
 *
 * `ready` orders are ignored: the kitchen asked to hear about work arriving, not
 * about work it has already finished.
 */
export function pickNewOrders<T extends { id: string; status?: string }>(
  known: ReadonlySet<string>,
  orders: readonly T[],
  options: { announce?: readonly string[] } = {},
): T[] {
  const announce = options.announce;
  return orders.filter((order) => {
    if (known.has(order.id)) return false;
    if (announce && order.status !== undefined && !announce.includes(order.status)) return false;
    return true;
  });
}
