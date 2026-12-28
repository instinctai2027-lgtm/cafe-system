'use client';

import { useEffect, useRef, useState } from 'react';

import { formatMoney } from '@/lib/ui/format';
import { useI18n } from '@/lib/i18n/client';
import { FullscreenToggle } from '@/components/fullscreen-toggle';
import { isSoundUnlocked, playChime, unlockSound } from '@/lib/alerts/sound';

interface DisplayOrder {
  orderNumber: number;
  currency: string;
  status: string;
  items: { name: string; quantity: number; unitMinor: number; lineTotalMinor: number; modifiers: string[] }[];
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  serviceChargeMinor: number;
  totalMinor: number;
}

interface DisplayView {
  publishedAt: string | null;
  cafeName?: string;
  branchName?: string;
  cashierName?: string | null;
  order: DisplayOrder | null;
  hideAfter?: string | null;
  draft?: {
    items: { name: string; quantity: number; unitMinor: number; lineTotalMinor: number }[];
    subtotalMinor: number;
    serviceChargeMinor?: number;
    taxMinor?: number;
    discountMinor?: number;
    totalMinor?: number;
  } | null;
  payment?: {
    mode: 'EWALLET' | 'INSTAPAY';
    walletNumber: string | null;
    instapayHandle: string | null;
  } | null;
  /** A manager call this counter made and nobody has answered yet. */
  managerCall?: { id: string; calledAt: string; calledByName: string } | null;
}

/** Where the device remembers the screen it was paired with. */
const STORAGE_KEY = 'cafe.display.token';

/**
 * The customer's screen: the order the cashier is working on, live.
 *
 * It re-reads the published order every few seconds and whenever the branch's
 * orders change, and falls back to the welcome screen the moment nothing is
 * published. The data comes from the display endpoint, which is scoped to this
 * branch's device token.
 */
export function DisplayScreen({
  branchId,
  displayToken,
  branchName,
  cafeName,
  initial,
}: {
  branchId: string;
  displayToken: string;
  branchName: string;
  cashierName?: string;
  cafeName?: string;
  initial: DisplayView;
}) {
  const { t } = useI18n();
  const [view, setView] = useState<DisplayView>(initial);
  const [soundReady, setSoundReady] = useState(false);
  /** The order whose "ready" chime already played, so it plays once. */
  const rungFor = useRef<number | null>(null);

  useEffect(() => {
    setSoundReady(isSoundUnlocked(`display:${displayToken}`));
  }, [displayToken]);
  // A call for the manager is shown to the room, not kept on the till's screen:
  // it flashes until somebody answers it or the cashier withdraws it.
  const managerBanner = view.managerCall ? (
    <div className="fixed inset-x-0 top-0 z-50 animate-pulse bg-red-600 px-6 py-4 text-center text-2xl font-bold text-white">
      {t('display.managerCalled')}
    </div>
  ) : null;


  useEffect(() => {
    const order = view.order;
    if (!order || order.status !== 'READY') return;
    if (rungFor.current === order.orderNumber) return;
    rungFor.current = order.orderNumber;
    playChime(0.35);
  }, [view.order]);

  useEffect(() => {
    // Scan once, and this device is paired: the token it was opened with is kept,
    // so a restart, a browser reopen or a power cut brings the same screen back
    // without anyone scanning again.
    try {
      window.localStorage.setItem(STORAGE_KEY, displayToken);
    } catch {
      // Private mode: the screen still works for this visit.
    }

    let cancelled = false;
    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    const load = async () => {
      const response = await fetch(`/api/display/state?token=${encodeURIComponent(displayToken)}`, {
        cache: 'no-store',
      }).catch(() => null);
      if (!response?.ok || cancelled) return;
      const body = (await response.json()) as { data?: DisplayView };
      if (!body.data) return;
      setView(body.data);
      // A finished order clears itself on the server; this makes the screen fall
      // back at the same moment instead of waiting for the next poll.
      if (hideTimer) clearTimeout(hideTimer);
      if (body.data.hideAfter) {
        const wait = Math.max(0, new Date(body.data.hideAfter).getTime() - Date.now()) + 500;
        hideTimer = setTimeout(() => void load(), wait);
      }
    };

    const interval = setInterval(load, 1200);
    const events = new EventSource(`/api/events?branch=${branchId}&display=${encodeURIComponent(displayToken)}`);
    events.addEventListener('orders', () => void load());
    return () => {
      cancelled = true;
      clearInterval(interval);
      if (hideTimer) clearTimeout(hideTimer);
      events.close();
    };
  }, [branchId, displayToken]);

  if (!view.order) {
    // The till is ringing items up: show them as they land, so the customer sees
    // the order being built instead of a blank welcome screen.
    if (view.draft && view.draft.items.length > 0 && view.payment) {
      const draftPayment = view.payment;
      const target = draftPayment.mode === 'INSTAPAY' ? draftPayment.instapayHandle : draftPayment.walletNumber;
      return (
        <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-neutral-950 p-10 text-center text-white">
          {managerBanner}
          <p className="text-2xl text-neutral-400">
            {draftPayment.mode === 'INSTAPAY' ? t('display.instapay') : t('display.ewallet')}
          </p>
          <p className="text-lg text-neutral-400">{t('display.amountToSend')}</p>
          <p className="text-6xl font-bold">
            {formatMoney(view.draft.totalMinor ?? view.draft.subtotalMinor, 'EGP')}
          </p>
          {target ? (
            <div className="mt-4">
              <p className="text-lg text-neutral-400">{t('display.sendTo')}</p>
              <p className="text-5xl font-semibold tracking-wide" dir="ltr">
                {target}
              </p>

            </div>
          ) : (
            <p className="text-2xl text-amber-300">{t('display.contactCashier')}</p>
          )}
          <p className="mt-8 text-sm text-neutral-600">
            {view.branchName || branchName}
          </p>
        </main>
      );
    }

    if (view.draft && view.draft.items.length > 0) {
      return (
        <main className="flex min-h-dvh flex-col gap-6 bg-neutral-950 p-10 text-white">
          {managerBanner}
          <header className="border-b border-neutral-800 pb-4 text-center">
            <h1 className="text-3xl font-semibold">{view.cafeName || cafeName || branchName}</h1>
            <p className="text-sm text-neutral-500">{view.branchName || branchName}</p>
          </header>
          <ul className="flex flex-1 flex-col gap-3">
            {view.draft.items.map((item, index) => (
              <li key={index} className="flex items-start justify-between gap-4 border-b border-neutral-900 pb-2">
                <p className="text-2xl font-medium">
                  {item.quantity} × {item.name}
                </p>
                <p className="text-2xl font-semibold">{formatMoney(item.lineTotalMinor, 'EGP')}</p>
              </li>
            ))}
          </ul>
          <section className="flex flex-col gap-1 border-t border-neutral-800 pt-4 text-xl">
            <Row label={t('display.subtotal')} value={formatMoney(view.draft.subtotalMinor, 'EGP')} />
            {(view.draft.serviceChargeMinor ?? 0) > 0 ? (
              <Row label={t('display.service')} value={formatMoney(view.draft.serviceChargeMinor!, 'EGP')} />
            ) : null}
            {(view.draft.taxMinor ?? 0) > 0 ? (
              <Row label={t('display.tax')} value={formatMoney(view.draft.taxMinor!, 'EGP')} />
            ) : null}
            {(view.draft.discountMinor ?? 0) > 0 ? (
              <Row label={t('display.discount')} value={`− ${formatMoney(view.draft.discountMinor!, 'EGP')}`} />
            ) : null}
            <div className="mt-2 flex items-baseline justify-between border-t border-neutral-800 pt-3">
              <span className="text-2xl text-neutral-300">{t('display.total')}</span>
              <span className="text-4xl font-bold">
                {formatMoney(view.draft.totalMinor ?? view.draft.subtotalMinor, 'EGP')}
              </span>
            </div>
          </section>
          <footer className="flex flex-col items-center gap-1 text-sm text-neutral-600">
            <p className="text-xs text-neutral-600">
              {view.branchName || branchName}
            </p>
          </footer>
        </main>
      );
    }

    return (
      <main className="relative flex min-h-dvh flex-col items-center justify-center gap-3 bg-neutral-950 p-10 text-center text-white">
        {/* A call made while no order is on the screen is still a customer
            waiting at the counter: the welcome screen has to show it too. */}
        {managerBanner}
        <div className="absolute end-4 top-4 text-neutral-600">
          <FullscreenToggle />
        </div>
        <h1 className="text-5xl font-semibold">{view.cafeName || cafeName || branchName}</h1>
        <p className="text-2xl text-neutral-500">{view.branchName || branchName}</p>
        <p className="text-xl text-neutral-400">{t('display.welcome')}</p>
        <p className="mt-8 text-sm text-neutral-600">
          {view.branchName || branchName}
        </p>
      </main>
    );
  }

  const order = view.order;


  if (order.status === 'READY') {
    return (
      <main className="relative flex min-h-dvh flex-col items-center justify-center gap-4 bg-emerald-950 p-10 text-center text-white">
        {managerBanner}
        <div className="absolute end-4 top-4 text-neutral-400">
          <FullscreenToggle />
        </div>
        <p className="text-3xl font-semibold text-emerald-300">{t('display.readyTitle')}</p>
        <p className="text-[9rem] font-black leading-none tabular-nums">
          <bdi>{order.orderNumber}</bdi>
        </p>
        <p className="text-3xl text-neutral-200">{t('display.readyLine')}</p>
        {soundReady ? null : (
          <button
            type="button"
            onClick={async () => {
              const ok = await unlockSound(`display:${displayToken}`);
              setSoundReady(ok);
              if (ok) playChime(0.35);
            }}
            className="mt-4 rounded-lg border border-emerald-500 px-3 py-2 text-sm text-emerald-200"
          >
            {t('alerts.enable')}
          </button>
        )}
        <p className="mt-6 text-sm text-neutral-500">
          {view.branchName || branchName}
        </p>
      </main>
    );
  }

  // While the cashier is taking an e-wallet or InstaPay payment, the screen stops
  // listing items and becomes a payment slip: the total first, then where to send
  // it. Cash and card keep the order on screen.
  const payment = view.payment ?? null;
  if (payment) {
    const target = payment.mode === 'INSTAPAY' ? payment.instapayHandle : payment.walletNumber;
    return (
      <main className="relative flex min-h-dvh flex-col items-center justify-center gap-8 bg-neutral-950 p-10 text-center text-white">
        <div className="absolute end-4 top-4 text-neutral-600">
          <FullscreenToggle />
        </div>
        <p className="text-2xl text-neutral-400">
          {payment.mode === 'INSTAPAY' ? t('display.instapay') : t('display.ewallet')}
        </p>
        {/* The amount the customer has to send comes first, above the number. */}
        <div className="flex flex-col items-center gap-1">
          <p className="text-lg text-neutral-400">{t('display.amountToSend')}</p>
          <p className="text-7xl font-bold tabular-nums">{formatMoney(order.totalMinor, order.currency)}</p>
        </div>
        {target ? (
          <div className="flex flex-col items-center gap-2">
            <p className="text-lg text-neutral-400">{t('display.sendTo')}</p>
            <p dir="ltr" className="text-5xl font-semibold tracking-wider tabular-nums">
              {target}
            </p>

          </div>
        ) : (
          <p className="text-2xl text-amber-300">{t('display.contactCashier')}</p>
        )}
        <p className="text-lg text-neutral-500">
          <bdi>#{order.orderNumber}</bdi>
        </p>
      </main>
    );
  }

  if (order.status === 'PAID' || order.status === 'SERVED') {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-neutral-950 p-10 text-center text-white">
        {/* The number is the point of this screen: it is what the customer came
            to collect, so it is the largest thing on the glass, exactly as on the
            printed receipt. */}
        <p className="text-sm uppercase tracking-[0.4em] text-neutral-500">{t('display.orderNumber')}</p>
        <p className="text-[9rem] font-black leading-none tabular-nums">
          <bdi>{order.orderNumber}</bdi>
        </p>
        <h1 className="mt-2 text-5xl font-bold">{t('display.thanks')}</h1>
        <p className="text-2xl text-emerald-400">{t('display.paid')}</p>
        <p className="text-lg text-neutral-400">{t('display.thanksLine')}</p>
        <p className="mt-6 text-sm text-neutral-600">
          {view.branchName || branchName}
        </p>
      </main>
    );
  }

  return (
    <main className="flex min-h-dvh flex-col gap-6 bg-neutral-950 p-10 text-white">
      <header className="flex items-baseline justify-between gap-4 border-b border-neutral-800 pb-4">
        <div className="text-neutral-600">
          <FullscreenToggle />
        </div>
        <div className="text-center">
          <h1 className="text-3xl font-semibold">{view.cafeName || cafeName || branchName}</h1>
          <p className="text-sm text-neutral-500">{view.branchName || branchName}</p>
        </div>
        <p className="text-2xl text-neutral-400">
          <bdi>#{order.orderNumber}</bdi>
        </p>
      </header>

      <ul className="flex flex-1 flex-col gap-3">
        {order.items.map((item, index) => (
          <li key={index} className="flex items-start justify-between gap-4 border-b border-neutral-900 pb-2">
            <div>
              <p className="text-2xl font-medium">
                {item.quantity} × {item.name}
              </p>
              {item.modifiers.length > 0 ? (
                <p className="text-sm text-neutral-500">{item.modifiers.join(' · ')}</p>
              ) : null}
              <p className="text-sm text-neutral-500">{formatMoney(item.unitMinor, order.currency)}</p>
            </div>
            <p className="text-2xl font-semibold">{formatMoney(item.lineTotalMinor, order.currency)}</p>
          </li>
        ))}
      </ul>

      <section className="flex flex-col gap-1 border-t border-neutral-800 pt-4 text-xl">
        <Row label={t('display.subtotal')} value={formatMoney(order.subtotalMinor, order.currency)} />
        {order.discountMinor > 0 ? (
          <Row label={t('display.discount')} value={`− ${formatMoney(order.discountMinor, order.currency)}`} />
        ) : null}
        {order.taxMinor > 0 ? (
          <Row label={t('display.tax')} value={formatMoney(order.taxMinor, order.currency)} />
        ) : null}
        {order.serviceChargeMinor > 0 ? (
          <Row label={t('display.service')} value={formatMoney(order.serviceChargeMinor, order.currency)} />
        ) : null}
        <div className="mt-2 flex items-baseline justify-between border-t border-neutral-800 pt-3">
          <span className="text-2xl text-neutral-300">{t('display.total')}</span>
          <span className="text-4xl font-bold">{formatMoney(order.totalMinor, order.currency)}</span>
        </div>
      </section>

      <footer className="flex flex-col items-center gap-1 text-sm text-neutral-600">
        <div className="flex justify-center gap-6">
          <span>{t('display.payCash')}</span>
          <span>{t('display.payCard')}</span>
          <span>{t('display.payWallet')}</span>
        </div>
        <p className="text-xs text-neutral-600">
          {view.branchName || branchName}
        </p>
      </footer>
    </main>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between text-neutral-400">
      <span>{label}</span>
      <span className="text-neutral-200">{value}</span>
    </div>
  );
}
