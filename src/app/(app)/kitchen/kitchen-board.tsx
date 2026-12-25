'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { OrderView } from '@/server/services/order-view';
import { useI18n } from '@/lib/i18n/client';
import { apiFetch } from '@/lib/ui/api';
import { errorMessage } from '@/lib/ui/error-message';

import { createPoller } from '@/lib/polling';
import { formatMoney, formatTime, minutesSince } from '@/lib/ui/format';

const COLUMNS = [
  { status: 'SUBMITTED', label: 'kitchen.column.new' },
  { status: 'IN_PREP', label: 'kitchen.column.inProgress' },
  { status: 'READY', label: 'kitchen.column.ready' },
] as const;

interface KitchenBoardProps {
  branches: { id: string; name: string }[];
  branchId: string;
  station: 'KITCHEN' | 'BAR';
  currency: string;
}

export function KitchenBoard({ branches, branchId, station, currency }: KitchenBoardProps) {
  const { t, locale } = useI18n();
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [connected, setConnected] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyItem, setBusyItem] = useState<string | null>(null);

  const fetchOrders = useCallback(async () => {
    const data = await apiFetch<{ orders: OrderView[]; nextSince: string }>(
      `/api/orders?branchId=${branchId}&status=SUBMITTED,IN_PREP,READY&station=${station}`,
    );
    return data;
  }, [branchId, station]);

  const load = useCallback(async () => {
    const data = await fetchOrders();
    setOrders(data.orders);
    setConnected(true);
  }, [fetchOrders]);

  useEffect(() => {
    void load().catch(() => setConnected(false));
    const poller = createPoller<OrderView>({
      baseIntervalMs: 5_000,
      maxIntervalMs: 30_000,
      isHidden: () => typeof document !== 'undefined' && document.hidden,
      fetchPage: async () => {
        const data = await fetchOrders();
        return { items: data.orders, cursor: data.nextSince };
      },
      onPage: (items) => {
        setConnected(true);
        setOrders(items);
      },
      onError: () => setConnected(false),
    });
    poller.start();
    return () => poller.stop();
  }, [fetchOrders, load]);

  async function advance(order: OrderView, itemId: string, status: 'IN_PREP' | 'READY' | 'SERVED') {
    setBusyItem(itemId);
    setError(null);
    try {
      await apiFetch(`/api/orders/${order.id}/items/${itemId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      await load();
    } catch (caught) {
      setError(errorMessage(caught, t, 'kitchen.updateFailed'));
    } finally {
      setBusyItem(null);
    }
  }

  const byStatus = useMemo(() => {
    const map = new Map<string, OrderView[]>();
    for (const order of orders) {
      const list = map.get(order.status) ?? [];
      list.push(order);
      map.set(order.status, list);
    }
    return map;
  }, [orders]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{station === 'BAR' ? t('kitchen.barTitle') : t('kitchen.title')}</h1>
          <p className="text-sm text-neutral-500">
            {t('kitchen.openTickets', { count: orders.length })} · {connected ? t('kitchen.live') : t('kitchen.reconnecting')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {(['KITCHEN', 'BAR'] as const).map((entry) => (
            <Link
              key={entry}
              href={`/kitchen?branch=${branchId}&station=${entry}`}
              className={`rounded-md px-2.5 py-1.5 text-xs font-medium ${
                entry === station ? 'bg-neutral-900 text-white' : 'bg-white ring-1 ring-neutral-200'
              }`}
            >
              {entry === 'BAR' ? t('kitchen.station.bar') : t('kitchen.station.kitchen')}
            </Link>
          ))}
          {branches.length > 1 ? (
            <span className="ms-2 text-xs text-neutral-500">{branches.find((b) => b.id === branchId)?.name}</span>
          ) : null}
        </div>
      </div>

      {error ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

      <div className="grid gap-3 lg:grid-cols-3">
        {COLUMNS.map((column) => {
          const columnOrders = byStatus.get(column.status) ?? [];
          return (
            <section key={column.status} className="rounded-xl border border-neutral-200 bg-white">
              <header className="flex items-center justify-between border-b border-neutral-100 px-3 py-2">
                <h2 className="text-sm font-semibold">{t(column.label)}</h2>
                <span className="text-xs text-neutral-400">{columnOrders.length}</span>
              </header>
              <ul className="flex flex-col gap-2 p-2">
                {columnOrders.length === 0 ? (
                  <li className="px-2 py-6 text-center text-xs text-neutral-400">{t('kitchen.nothing')}</li>
                ) : null}
                {columnOrders.map((order) => {
                  const items = order.items.filter((item) => item.station === station && item.status !== 'CANCELLED');
                  if (items.length === 0) return null;
                  return (
                    <li key={order.id} className="rounded-lg border border-neutral-200 p-2.5">
                      <div className="flex items-center justify-between text-sm">
                        <span className="font-semibold"><bdi>#{order.orderNumber}</bdi></span>
                        <span className="text-xs text-neutral-500">
                          {formatTime(order.placedAt ?? order.createdAt)} ·{' '}
                          {minutesSince(order.placedAt ?? order.createdAt)}m
                        </span>
                      </div>
                      <p className="text-xs text-neutral-500">
                        {order.tableId ? t('common.table') : t('common.takeaway')} · {formatMoney(order.totalMinor, currency)}
                      </p>
                      <ul className="mt-2 flex flex-col gap-1.5">
                        {items.map((item) => (
                          <li key={item.id} className="rounded bg-neutral-50 p-2">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <p className="text-sm font-medium">
                                  {item.quantity}× {locale === 'ar' && item.productNameAr ? item.productNameAr : item.productName}
                                </p>
                                {item.modifiers.length > 0 ? (
                                  <p className="text-xs text-neutral-500">
                                    {item.modifiers.map((modifier) => modifier.name).join(' · ')}
                                  </p>
                                ) : null}
                                {item.notes ? <p className="text-xs italic text-amber-700">{item.notes}</p> : null}
                              </div>
                              <span className="rounded bg-white px-1.5 py-0.5 text-[10px] uppercase text-neutral-500">
                                {t(`status.${item.status}` as 'status.PENDING')}
                              </span>
                            </div>
                            <div className="mt-1.5 flex gap-1">
                              {item.status === 'PENDING' ? (
                                <button
                                  type="button"
                                  disabled={busyItem === item.id}
                                  onClick={() => advance(order, item.id, 'IN_PREP')}
                                  className="rounded bg-neutral-900 px-2 py-1 text-xs font-medium text-white"
                                >
                                  {t('kitchen.start')}
                                </button>
                              ) : null}
                              {item.status === 'IN_PREP' ? (
                                <button
                                  type="button"
                                  disabled={busyItem === item.id}
                                  onClick={() => advance(order, item.id, 'READY')}
                                  className="rounded bg-emerald-600 px-2 py-1 text-xs font-medium text-white"
                                >
                                  {t('kitchen.ready')}
                                </button>
                              ) : null}
                              {item.status === 'READY' ? (
                                <button
                                  type="button"
                                  disabled={busyItem === item.id}
                                  onClick={() => advance(order, item.id, 'SERVED')}
                                  className="rounded border border-neutral-300 px-2 py-1 text-xs font-medium"
                                >
                                  {t('kitchen.pickedUp')}
                                </button>
                              ) : null}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
