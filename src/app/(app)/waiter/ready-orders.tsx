'use client';

import { useCallback, useEffect, useState } from 'react';
import type { OrderView } from '@/server/services/order-view';
import { useI18n } from '@/lib/i18n/client';
import { apiFetch } from '@/lib/ui/api';
import { errorMessage } from '@/lib/ui/error-message';
import { formatTime } from '@/lib/ui/format';
import { useBranchSignal } from '@/lib/use-branch-signal';

/**
 * Orders every station has finished, waiting to be carried to the table.
 *
 * Handing over is one act for the whole order, done by the person standing in
 * front of the customer - the waiter on the floor, or the cashier at the counter.
 * The stations themselves never deliver: they make the drinks and the food, the
 * ticket leaves their screen, and it arrives here.
 */
export function ReadyOrders({ branchId }: { branchId: string }) {
  const { t, locale } = useI18n();
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const data = await apiFetch<{ orders: OrderView[] }>(
      `/api/orders?branchId=${branchId}&readyToDeliver=1`,
    );
    setOrders(data.orders);
  }, [branchId]);

  useBranchSignal(branchId, () => {
    void load().catch(() => undefined);
  });

  useEffect(() => {
    void load().catch(() => undefined);
    const timer = setInterval(() => {
      void load().catch(() => undefined);
    }, 15_000);
    return () => clearInterval(timer);
  }, [load]);

  async function handOver(order: OrderView): Promise<void> {
    setBusy(order.id);
    setError(null);
    try {
      await apiFetch(`/api/orders/${order.id}/status`, {
        method: 'POST',
        body: JSON.stringify({ to: 'SERVED' }),
      });
      setOrders((previous) => previous.filter((entry) => entry.id !== order.id));
    } catch (caught) {
      setError(errorMessage(caught, t, 'waiter.handOverFailed'));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="flex flex-col gap-2 rounded-xl border border-neutral-200 bg-white p-3">
      <header className="flex items-baseline justify-between">
        <h2 className="text-sm font-semibold">{t('waiter.readyTitle')}</h2>
        <span className="text-xs tabular-nums text-neutral-400">{orders.length}</span>
      </header>

      {error ? <p className="rounded-lg bg-red-50 px-2 py-1.5 text-xs text-red-700">{error}</p> : null}

      {orders.length === 0 ? (
        <p className="py-3 text-center text-xs text-neutral-400">{t('waiter.readyEmpty')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {orders.map((order) => (
            <li key={order.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-emerald-50 p-2.5">
              <div className="min-w-0">
                <p className="text-base font-semibold tabular-nums">
                  <bdi>#{order.orderNumber}</bdi>
                  <span className="ms-2 text-xs font-normal text-neutral-600">
                    {order.tableId ? t('common.table') : t('common.takeaway')} ·{' '}
                    {formatTime(order.placedAt ?? order.createdAt)}
                  </span>
                </p>
                <p className="truncate text-xs text-neutral-600">
                  {order.items
                    .filter((item) => item.status !== 'CANCELLED')
                    .map((item) =>
                      `${item.quantity}× ${locale === 'ar' && item.productNameAr ? item.productNameAr : item.productName}`,
                    )
                    .join(' · ')}
                </p>
              </div>
              <button
                type="button"
                disabled={busy === order.id}
                onClick={() => void handOver(order)}
                className="min-h-12 rounded-lg bg-emerald-700 px-5 text-sm font-semibold text-white disabled:opacity-60"
              >
                {t('waiter.handOver')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
