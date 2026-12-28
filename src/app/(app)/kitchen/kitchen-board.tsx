'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { OrderView } from '@/server/services/order-view';
import { useI18n } from '@/lib/i18n/client';
import { apiFetch } from '@/lib/ui/api';
import { errorMessage } from '@/lib/ui/error-message';

import { createPoller } from '@/lib/polling';
import { useBranchSignal } from '@/lib/use-branch-signal';
import { OrderAlerts } from '@/components/order-alerts';
import { formatMoney, formatTime, minutesSince } from '@/lib/ui/format';

interface KitchenBoardProps {
  branches: { id: string; name: string }[];
  branchId: string;
  station: 'KITCHEN' | 'BAR' | 'BAKERY';
  currency: string;
}

/**
 * The stations one screen is responsible for.
 *
 * Bakery work is kitchen work: a branch with croissants on the menu and no
 * dedicated bakery screen would otherwise leave those tickets on no board at
 * all. The kitchen tab carries the bakery items too, and a bakery tab exists for
 * a branch that wants the pastry counter on its own screen.
 */
const STATIONS_OF: Record<KitchenBoardProps['station'], readonly string[]> = {
  KITCHEN: ['KITCHEN', 'BAKERY'],
  BAKERY: ['BAKERY'],
  BAR: ['BAR'],
};

/**
 * The station screen: two columns and one button per ticket.
 *
 * A station makes a ticket, not a line: the barista pulls two espressos for one
 * order together and hands the tray over together, so the ticket moves as a unit
 * - "start" moves every item of this station in it, "ready" finishes them. The
 * moment the last item is ready the ticket leaves the board; handing the order
 * over is the waiter's job, done once for the whole order, and that is what
 * moves it to SERVED.
 */
export function KitchenBoard({ branches, branchId, station, currency }: KitchenBoardProps) {
  const { t, locale } = useI18n();
  const [orders, setOrders] = useState<OrderView[]>([]);
  const [connected, setConnected] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyOrder, setBusyOrder] = useState<string | null>(null);
  const [scan, setScan] = useState('');
  const [scanNotice, setScanNotice] = useState<string | null>(null);
  const [scanBusy, setScanBusy] = useState(false);

  const mine = STATIONS_OF[station];
  const compact = station === 'BAR';

  const fetchOrders = useCallback(async () => {
    const data = await apiFetch<{ orders: OrderView[]; nextSince: string }>(
      `/api/orders?branchId=${branchId}&status=SUBMITTED,IN_PREP,READY,PAID&station=${mine.join(',')}`,
    );
    return data;
  }, [branchId, mine]);

  const load = useCallback(async () => {
    const data = await fetchOrders();
    setOrders(data.orders);
    setConnected(true);
  }, [fetchOrders]);

  // The branch's stream is the fast path; the poller below is the safety net for
  // a stream the tablet's browser has quietly dropped.
  useBranchSignal(branchId, () => {
    void load().catch(() => setConnected(false));
  });

  useEffect(() => {
    void load().catch(() => setConnected(false));
    const poller = createPoller<OrderView>({
      baseIntervalMs: 10_000,
      maxIntervalMs: 30_000,
      // A station screen keeps polling in the background: in a real cafe it is a
      // tab behind the till or a minimised window, and a ticket that waits for
      // somebody to click the tab is a ticket nobody cooked.
      isHidden: () => false,
      fetchPage: async () => {
        const data = await fetchOrders();
        return { items: data.orders, cursor: data.nextSince };
      },
      onPage: (items) => {
        setConnected(true);
        setOrders((previous) => {
          const byId = new Map(previous.map((order) => [order.id, order]));
          for (const order of items) byId.set(order.id, order);
          return [...byId.values()].sort((a, b) => a.orderNumber - b.orderNumber);
        });
      },
      onError: () => setConnected(false),
    });
    poller.start();
    return () => poller.stop();
  }, [fetchOrders, load]);

  /** Start or finish every item this station owns in the ticket, in one call. */
  async function advanceTicket(order: OrderView, status: 'IN_PREP' | 'READY') {
    setBusyOrder(order.id);
    setError(null);
    try {
      await apiFetch(`/api/orders/${order.id}/station`, {
        method: 'POST',
        body: JSON.stringify({ station, status }),
      });
      await load();
    } catch (caught) {
      setError(errorMessage(caught, t, 'kitchen.updateFailed'));
    } finally {
      setBusyOrder(null);
    }
  }

  /**
   * A scanned ticket names the order; the station's items move together.
   *
   * Pending items start preparation, and a second scan of the same ticket marks
   * the ones in preparation as ready - the paper in the barista's hand is the
   * input, so nothing has to be picked off a column first.
   */
  async function scanTicket(raw: string) {
    const number = raw.replace(/\D/g, '');
    setScan('');
    setScanNotice(null);
    if (!number) return;
    const order = orders.find((entry) => String(entry.orderNumber) === number);
    if (!order) {
      setScanNotice(t('kitchen.scanUnknown', { number }));
      return;
    }
    const items = order.items.filter(
      (item) => mine.includes(item.station) && item.status !== 'CANCELLED' && item.status !== 'SERVED',
    );
    const pending = items.filter((item) => item.status === 'PENDING');
    if (items.length === 0) {
      setScanNotice(t('kitchen.scanNothing', { number }));
      return;
    }
    const next = pending.length > 0 ? 'IN_PREP' : 'READY';
    setScanBusy(true);
    try {
      await apiFetch(`/api/orders/${order.id}/station`, {
        method: 'POST',
        body: JSON.stringify({ station, status: next }),
      });
      setScanNotice(next === 'IN_PREP' ? t('kitchen.scanStarted', { number }) : t('kitchen.scanReady', { number }));
      await load();
    } catch (caught) {
      setError(errorMessage(caught, t, 'kitchen.updateFailed'));
    } finally {
      setScanBusy(false);
    }
  }

  /**
   * The column a ticket belongs in, from this station's own items.
   *
   * Not from the order's status: the till takes the money when the order is rung
   * up, so a paid bill is PAID while its food has not been started. And a ticket
   * whose items are all ready is finished here - it leaves the board instead of
   * waiting for someone to tap it away.
   */
  const columns = useMemo(() => {
    const fresh: OrderView[] = [];
    const working: OrderView[] = [];
    for (const order of orders) {
      const items = order.items.filter(
        (item) => mine.includes(item.station) && item.status !== 'CANCELLED' && item.status !== 'SERVED',
      );
      if (items.length === 0) continue;
      if (items.every((item) => item.status === 'READY')) continue;
      if (items.some((item) => item.status === 'IN_PREP' || item.status === 'READY')) working.push(order);
      else fresh.push(order);
    }
    return [
      { key: 'new' as const, label: t('kitchen.column.new'), orders: fresh },
      { key: 'working' as const, label: t('kitchen.column.inProgress'), orders: working },
    ];
  }, [orders, mine, t]);

  const openTickets = columns[0].orders.length + columns[1].orders.length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">
            {station === 'BAR' ? t('kitchen.barTitle') : station === 'BAKERY' ? t('kitchen.bakeryTitle') : t('kitchen.title')}
          </h1>
          <p className="text-sm text-neutral-500">
            {t('kitchen.openTickets', { count: openTickets })} · {connected ? t('kitchen.live') : t('kitchen.reconnecting')}
            {compact ? ` · ${t('kitchen.barHint')}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {(['KITCHEN', 'BAR', 'BAKERY'] as const).map((entry) => (
            <Link
              key={entry}
              href={`/kitchen?branch=${branchId}&station=${entry}`}
              className={`inline-flex min-h-12 items-center rounded-md px-4 text-sm font-medium ${
                entry === station ? 'bg-neutral-900 text-white' : 'bg-white ring-1 ring-neutral-200'
              }`}
            >
              {entry === 'BAR'
                ? t('kitchen.station.bar')
                : entry === 'BAKERY'
                  ? t('kitchen.station.bakery')
                  : t('kitchen.station.kitchen')}
            </Link>
          ))}
          {branches.length > 1 ? (
            <span className="ms-2 text-xs text-neutral-500">{branches.find((b) => b.id === branchId)?.name}</span>
          ) : null}
          <input
            value={scan}
            onChange={(event) => setScan(event.target.value.replace(/\D/g, '').slice(0, 12))}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              void scanTicket(scan);
            }}
            inputMode="numeric"
            dir="ltr"
            disabled={scanBusy}
            placeholder={t('kitchen.scanPlaceholder')}
            className="ms-2 min-h-12 w-40 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {/* A station that has to watch the screen misses orders: it is told. */}
        <OrderAlerts
          branchId={branchId}
          screen={station === 'BAR' ? 'bar' : 'kitchen'}
          orders={orders.map((order) => ({ id: order.id, orderNumber: order.orderNumber, status: order.status }))}
          announce={['SUBMITTED']}
        />
      </div>

      {scanNotice ? <p className="rounded-lg bg-neutral-900 px-3 py-2 text-sm text-white">{scanNotice}</p> : null}
      {error ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

      <div className="grid gap-3 lg:grid-cols-2">
        {columns.map((column) => (
          <section key={column.key} className="rounded-xl border border-neutral-200 bg-white">
            <header className="flex items-center justify-between border-b border-neutral-100 px-3 py-2">
              <h2 className="text-sm font-semibold">{column.label}</h2>
              <span className="text-sm tabular-nums text-neutral-400">{column.orders.length}</span>
            </header>
            <ul className="flex flex-col gap-2 p-2">
              {column.orders.length === 0 ? (
                <li className="px-2 py-6 text-center text-xs text-neutral-400">{t('kitchen.nothing')}</li>
              ) : null}
              {column.orders.map((order) => {
                const items = order.items.filter(
                  (item) => mine.includes(item.station) && item.status !== 'CANCELLED' && item.status !== 'SERVED',
                );
                if (items.length === 0) return null;
                const started = items.some((item) => item.status === 'IN_PREP' || item.status === 'READY');
                const quantity = items.reduce((sum, item) => sum + item.quantity, 0);
                return (
                  <li key={order.id} className="rounded-lg border border-neutral-200 p-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-base font-semibold tabular-nums">
                          <bdi>#{order.orderNumber}</bdi>
                        </p>
                        <p className="text-xs text-neutral-500">
                          {order.tableId ? t('common.table') : t('common.takeaway')} ·{' '}
                          <span className="tabular-nums">{formatTime(order.placedAt ?? order.createdAt)}</span> ·{' '}
                          <span className="tabular-nums">{minutesSince(order.placedAt ?? order.createdAt)}m</span>
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span
                          className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                            started ? 'bg-amber-100 text-amber-900' : 'bg-neutral-200 text-neutral-800'
                          }`}
                        >
                          {started ? t('status.IN_PREP') : t('status.PENDING')}
                        </span>
                        <Link
                          href={`/print/ticket/${order.id}?station=${station}`}
                          target="_blank"
                          className="text-[10px] font-normal text-neutral-500 underline"
                        >
                          {t('kitchen.printTicket')}
                        </Link>
                      </div>
                    </div>

                    <ul className="mt-2 flex flex-col gap-1">
                      {groupItems(items).map((line) => (
                        <li key={line.key} className="rounded bg-neutral-50 px-2 py-1.5">
                          <p className="text-base font-semibold">
                            <span className="tabular-nums">{line.quantity}×</span>{' '}
                            {locale === 'ar' && line.nameAr ? line.nameAr : line.name}
                          </p>
                          {line.options.length > 0 ? (
                            <p className="text-sm text-neutral-700">{line.options.join(' · ')}</p>
                          ) : null}
                          {line.notes ? <p className="text-sm font-medium text-amber-700">{line.notes}</p> : null}
                        </li>
                      ))}
                    </ul>

                    <div className="mt-2 flex items-center justify-between gap-2">
                      <span className="text-[11px] tabular-nums text-neutral-500">
                        {compact
                          ? t('kitchen.itemCount', { count: quantity })
                          : t('kitchen.stationTotal', {
                              count: quantity,
                              amount: formatMoney(
                                items.reduce((sum, item) => sum + item.lineTotalMinor, 0),
                                currency,
                              ),
                            })}
                      </span>
                      <button
                        type="button"
                        disabled={busyOrder === order.id}
                        onClick={() => void advanceTicket(order, started ? 'READY' : 'IN_PREP')}
                        className={`min-h-14 min-w-40 rounded-lg px-6 text-base font-semibold text-white disabled:opacity-60 ${
                          started ? 'bg-emerald-600' : 'bg-neutral-900'
                        }`}
                      >
                        {started ? t('kitchen.ready') : t('kitchen.start')}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

interface TicketLine {
  key: string;
  name: string;
  nameAr: string | null;
  quantity: number;
  options: string[];
  notes: string | null;
}

/**
 * Two espressos on a ticket are one line with a quantity, not two lines.
 *
 * The barista reads the drink once and the count next to it, which is how a
 * ticket is called out loud. Options and notes are part of the identity: a latte
 * with oat milk is a different line from a latte.
 */
function groupItems(
  items: OrderView['items'],
): TicketLine[] {
  const map = new Map<string, TicketLine>();
  for (const item of items) {
    const options = item.modifiers.map((modifier) => modifier.name);
    const key = [item.productId, options.join('|'), item.notes ?? ''].join('::');
    const existing = map.get(key);
    if (existing) {
      existing.quantity += item.quantity;
      continue;
    }
    map.set(key, {
      key,
      name: item.productName,
      nameAr: item.productNameAr ?? null,
      quantity: item.quantity,
      options,
      notes: item.notes ?? null,
    });
  }
  return [...map.values()];
}
