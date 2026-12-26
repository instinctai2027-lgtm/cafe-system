'use client';

import { useEffect, useState } from 'react';

import { formatMoney } from '@/lib/ui/format';
import { useI18n } from '@/lib/i18n/client';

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
  order: DisplayOrder | null;
}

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
  kioskToken,
  branchName,
  initial,
}: {
  branchId: string;
  kioskToken: string;
  branchName: string;
  initial: DisplayView;
}) {
  const { t } = useI18n();
  const [view, setView] = useState<DisplayView>(initial);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const response = await fetch(`/api/display/state?kiosk=${encodeURIComponent(kioskToken)}`, {
        cache: 'no-store',
      }).catch(() => null);
      if (!response?.ok || cancelled) return;
      const body = (await response.json()) as { data?: DisplayView };
      if (body.data) setView(body.data);
    };

    const interval = setInterval(load, 4000);
    const events = new EventSource(
      `/api/events?branch=${branchId}&kiosk=${encodeURIComponent(kioskToken)}`,
    );
    events.addEventListener('orders', () => void load());
    return () => {
      cancelled = true;
      clearInterval(interval);
      events.close();
    };
  }, [branchId, kioskToken]);

  if (!view.order) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-neutral-950 p-10 text-center text-white">
        <h1 className="text-4xl font-semibold">{branchName}</h1>
        <p className="text-xl text-neutral-400">{t('display.welcome')}</p>
      </main>
    );
  }

  const order = view.order;
  return (
    <main className="flex min-h-dvh flex-col gap-6 bg-neutral-950 p-10 text-white">
      <header className="flex items-baseline justify-between border-b border-neutral-800 pb-4">
        <h1 className="text-3xl font-semibold">{branchName}</h1>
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

      <footer className="flex justify-center gap-6 text-sm text-neutral-500">
        <span>{t('display.payCash')}</span>
        <span>{t('display.payCard')}</span>
        <span>{t('display.payWallet')}</span>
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
