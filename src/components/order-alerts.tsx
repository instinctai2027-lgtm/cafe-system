'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useI18n } from '@/lib/i18n/client';
import { isSoundUnlocked, playChime, unlockSound } from '@/lib/alerts/sound';
import { loadAnnounced, pickNewOrders, saveAnnounced } from '@/lib/alerts/new-orders';

/**
 * The alert a working screen gives when an order lands.
 *
 * A kitchen that has to watch the screen is a kitchen that misses orders, so the
 * board says it out loud: a chime, a banner naming the order numbers, and - if
 * the person allowed it - a desktop notification. The sound needs one click to
 * start, which the same banner asks for the first time and remembers afterwards.
 *
 * An order is announced once. The ids are kept per screen and branch, so a
 * refresh, a page change or a poll never repeats the same order, and the banner
 * is dismissed by opening the order it names or by pressing its own button.
 */
export function OrderAlerts({
  branchId,
  screen,
  orders,
  announce,
}: {
  branchId: string;
  /** Which screen this is, so its announcements are kept apart from the others. */
  screen: string;
  /** The orders currently on the screen. */
  orders: readonly { id: string; orderNumber: number; status?: string }[];
  /** The statuses worth announcing; omit to announce every order that appears. */
  announce?: readonly string[];
}) {
  const { t } = useI18n();
  const scope = `${branchId}:${screen}`;
  const [unlocked, setUnlocked] = useState(false);
  const [fresh, setFresh] = useState<{ id: string; orderNumber: number }[]>([]);
  const announced = useRef<Set<string>>(new Set());
  const ready = useRef(false);

  useEffect(() => {
    announced.current = loadAnnounced(scope);
    setUnlocked(isSoundUnlocked(scope));
    ready.current = true;
  }, [scope]);

  const notify = useCallback(
    (numbers: readonly number[]) => {
      if (typeof window === 'undefined' || !('Notification' in window)) return;
      if (Notification.permission !== 'granted') return;
      const title = numbers.length === 1 ? `#${numbers[0]}` : numbers.map((number) => `#${number}`).join(' · ');
      try {
        new Notification(t('alerts.newOrderTitle'), { body: title, tag: `cafe-order-${branchId}`, silent: true });
      } catch {
        // A notification the browser refuses must not take the banner with it.
      }
    },
    [t, branchId],
  );

  // Everything the screen shows that it has not announced yet.
  useEffect(() => {
    if (!ready.current) return;
    const next = pickNewOrders(announced.current, orders, { announce });
    if (next.length === 0) return;
    for (const order of next) announced.current.add(order.id);
    saveAnnounced(scope, announced.current);
    setFresh((current) => [...current, ...next.map((order) => ({ id: order.id, orderNumber: order.orderNumber }))]);
    playChime();
    notify(next.map((order) => order.orderNumber));
  }, [orders, announce, scope, notify]);


  const unlock = useCallback(async () => {
    const ok = await unlockSound(scope);
    setUnlocked(ok);
    if (ok) {
      playChime();
      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
        void Notification.requestPermission();
      }
    }
  }, [scope]);

  const dismiss = useCallback(() => setFresh([]), []);
  const numbers = useMemo(() => fresh.map((order) => order.orderNumber), [fresh]);

  if (!unlocked) {
    return (
      <button
        type="button"
        onClick={() => void unlock()}
        className="rounded-xl border border-amber-400 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 dark:border-amber-600 dark:bg-amber-950 dark:text-amber-100"
      >
        {t('alerts.enable')}
      </button>
    );
  }

  if (numbers.length === 0) {
    return (
      <button
        type="button"
        onClick={() => {
          playChime();
          if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'default') {
            void Notification.requestPermission();
          }
        }}
        className="rounded-lg border border-neutral-300 px-2.5 py-1 text-xs text-neutral-600 dark:border-neutral-700 dark:text-neutral-300"
        title={t('alerts.testHint')}
      >
        {t('alerts.test')}
      </button>
    );
  }

  return (
    <div className="flex items-center gap-2 rounded-xl bg-emerald-600 px-3 py-2 text-sm font-semibold text-white shadow-lg">
      <span className="animate-pulse">🔔</span>
      <span>
        {t('alerts.newOrder')} {numbers.map((number) => `#${number}`).join(' · ')}
      </span>
      <button type="button" onClick={dismiss} className="ms-2 rounded bg-white/20 px-2 py-0.5 text-xs">
        {t('alerts.dismiss')}
      </button>
    </div>
  );
}
