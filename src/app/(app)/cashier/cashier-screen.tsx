'use client';

import { createRequestKeys } from '@/lib/request-key';
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { OrderView } from '@/server/services/order-view';
import { useI18n } from '@/lib/i18n/client';
import { apiFetch } from '@/lib/ui/api';
import { errorMessage } from '@/lib/ui/error-message';

import { LiveRefresh } from '@/components/live-refresh';
import { PasswordField } from '@/components/password-field';
import { FullscreenToggle } from '@/components/fullscreen-toggle';
import { MyScreen } from './my-screen';
import { formatMoney, formatTime } from '@/lib/ui/format';
import { createPoller } from '@/lib/polling';

interface ShiftSummary {
  id: string;
  openingFloatMinor: number;
  openedAt: string;
}

interface CashierScreenProps {
  branches: { id: string; name: string }[];
  branchId: string;
  currency: string;
  receiptHeader: string;
  receiptFooter: string | null;
  initialOrders: OrderView[];
  /** Orders placed on the customer website, shown in their own section. */
  onlineOrders: OrderView[];
  initialShift: ShiftSummary | null;
}

const METHODS = ['CASH', 'CARD', 'WALLET'] as const;

export function CashierScreen({
  branchId,
  currency,
  receiptHeader,
  receiptFooter,
  initialOrders,
  onlineOrders,
  initialShift,
}: CashierScreenProps) {
  const { t, locale } = useI18n();
  const [keys] = useState(createRequestKeys);
  const [orders, setOrders] = useState(initialOrders);
  const [selectedId, setSelectedId] = useState<string | null>(initialOrders[0]?.id ?? null);
  const [shift, setShift] = useState<ShiftSummary | null>(initialShift);
  const [method, setMethod] = useState<(typeof METHODS)[number]>('CASH');
  const [amount, setAmount] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<OrderView | null>(null);
  const [floatInput, setFloatInput] = useState('0');
  // A barcode scanner types the order number and presses Enter, so the field is
  // just a filter: no new endpoint, no new permission.
  const [scan, setScan] = useState('');
  /**
   * Two jobs on one screen: taking money for a customer standing at the till,
   * and settling the orders that came in through the customer website. The
   * switch keeps them apart instead of stacking both lists on top of each other.
   */
  const [mode, setMode] = useState<'CASHIER' | 'ONLINE'>('CASHIER');
  const [countedInput, setCountedInput] = useState('');
  const [managerPin, setManagerPin] = useState('');
  const [zReport, setZReport] = useState<Record<string, unknown> | null>(null);
  const [paper, setPaper] = useState<'58' | '80'>('80');
  const [discountKind, setDiscountKind] = useState<'PERCENT' | 'AMOUNT'>('PERCENT');
  const [discountValue, setDiscountValue] = useState('');
  const [discountReason, setDiscountReason] = useState('');
  const [discountPin, setDiscountPin] = useState('');
  const [discountCode, setDiscountCode] = useState('');
  const [codePreview, setCodePreview] = useState<{ label: string; appliesMinor: number | null; remainingUses: number | null } | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [splitOpen, setSplitOpen] = useState(false);
  /**
   * What the customer handed over, for a cash sale.
   *
   * The change is shown before the payment is recorded, so the cashier reads the
   * note back to the customer instead of doing arithmetic at the till. Leaving it
   * empty records the exact amount, which is what a card or a wallet does.
   */
  const [received, setReceived] = useState('');
  const [changeMinor, setChangeMinor] = useState<number | null>(null);

  const selected = useMemo(() => orders.find((order) => order.id === selectedId) ?? null, [orders, selectedId]);
  const remainingMinor = selected ? selected.totalMinor - selected.paidMinor : 0;

  const reload = useCallback(async () => {
    const data = await apiFetch<{ orders: OrderView[]; nextSince: string }>(
      `/api/orders?branchId=${branchId}&status=SUBMITTED,IN_PREP,READY,SERVED,PAID&outstanding=1`,
    );
    setOrders(data.orders);
  }, [branchId]);

  // Same poller as the kitchen screen: incremental by `since`, backs off when the
  // network misbehaves, and pauses while the tab is hidden.
  const pollerRef = useRef<ReturnType<typeof createPoller<OrderView>> | null>(null);
  // Tell the screen behind the counter which order this till is working on.
  // The display only ever reads it back through a branch-scoped query.
  const publishedRef = useRef<string | null>(null);
  useEffect(() => {
    // No button: whatever this till is working on is what the customer sees, and
    // an empty panel puts the screen back to its welcome state. The payment mode
    // rides along, so choosing an e-wallet or InstaPay turns the customer's screen
    // into a payment slip with this cashier's number on it. A failure here is
    // silent because the display must never block the till.
    const key = `${selectedId ?? ''}:${method}`;
    if (publishedRef.current === key) return;
    publishedRef.current = key;
    void apiFetch('/api/display/publish', {
      method: 'POST',
      body: JSON.stringify({ branchId, orderId: selectedId, paymentMode: method }),
    }).catch(() => {});
  }, [selectedId, branchId, method]);

  useEffect(() => {
    const poller = createPoller<OrderView>({
      baseIntervalMs: 5_000,
      maxIntervalMs: 60_000,
      isHidden: () => typeof document !== 'undefined' && document.hidden,
      fetchPage: async (cursor) => {
        const query = new URLSearchParams({
          branchId,
          status: 'SUBMITTED,IN_PREP,READY,SERVED,PAID',
          outstanding: '1',
          ...(cursor ? { since: cursor } : {}),
        });
        const data = await apiFetch<{ orders: OrderView[]; nextSince: string }>(`/api/orders?${query.toString()}`);
        return { items: data.orders, cursor: data.nextSince };
      },
      onPage: (items) => {
        if (items.length === 0) return;
        setOrders((current) => {
          const byId = new Map(current.map((order) => [order.id, order] as const));
          for (const order of items) byId.set(order.id, order);
          return [...byId.values()];
        });
      },
    });
    pollerRef.current = poller;
    poller.start();
    return () => poller.stop();
  }, [branchId]);

  useEffect(() => {
    setAmount(remainingMinor > 0 ? (remainingMinor / 100).toFixed(2) : '');
  }, [remainingMinor, selectedId]);

  async function checkCode() {
    const typed = discountCode.trim();
    if (!typed || !selected) {
      setCodePreview(null);
      setCodeError(null);
      return;
    }
    try {
      const data = await apiFetch<{
        preview: { label: string; appliesMinor: number | null; remainingUses: number | null };
      }>('/api/discount-codes/lookup', {
        method: 'POST',
        body: JSON.stringify({ code: typed, orderId: selected.id }),
      });
      setCodePreview(data.preview);
      setCodeError(null);
    } catch (caught) {
      setCodePreview(null);
      setCodeError(errorMessage(caught, t, 'cashier.codeInvalid'));
    }
  }

  /** What the customer gets back, worked out before anything is recorded. */
  const changePreview = (() => {
    if (method !== 'CASH' || received.trim() === '') return 0;
    const handed = Math.round((Number.parseFloat(received) || 0) * 100);
    const due = splitOpen ? Math.round((Number.parseFloat(amount) || 0) * 100) : remainingMinor;
    return Math.max(0, handed - due);
  })();

  async function takePayment() {
    if (!selected) return;
    // The total is the order's, not a number the cashier types. A split payment
    // is the only way to record less than the full amount.
    const minor = splitOpen ? Math.round(Number.parseFloat(amount) * 100) : remainingMinor;
    if (!Number.isFinite(minor) || minor <= 0) {
      setError(t('cashier.enterAmount'));
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    const signature = `pay:${selected.id}:${method}:${minor}`;
    try {
      const receivedMinor =
        method === 'CASH' && received.trim() !== ''
          ? Math.round(Number.parseFloat(received) * 100)
          : null;
      if (receivedMinor !== null && (!Number.isFinite(receivedMinor) || receivedMinor < minor)) {
        setError(t('cashier.receivedTooLow'));
        setBusy(false);
        return;
      }
      const paid = await apiFetch<{ changeMinor: number }>(`/api/orders/${selected.id}/payments`, {
        method: 'POST',
        headers: { 'idempotency-key': keys.keyFor(signature) },
        body: JSON.stringify({
          method,
          amountMinor: minor,
          ...(receivedMinor !== null ? { receivedMinor } : {}),
        }),
      });
      setChangeMinor(paid.changeMinor);
      setReceived('');
      keys.done(signature);
      await reload();
      const refreshed = await apiFetch<{ order: OrderView }>(`/api/orders/${selected.id}`);
      setMessage(
        refreshed.order.status === 'PAID'
          ? `Order #${refreshed.order.orderNumber} settled.`
          : `Payment recorded. ${formatMoney(refreshed.order.totalMinor - refreshed.order.paidMinor, currency)} left.`,
      );
      if (refreshed.order.status === 'PAID') setReceipt(refreshed.order);
    } catch (caught) {
      setError(errorMessage(caught, t, 'cashier.paymentFailed'));
    } finally {
      setBusy(false);
    }
  }

  async function applyDiscount(remove = false) {
    if (!selected) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      if (remove) {
        await apiFetch(`/api/orders/${selected.id}/discount`, {
          method: 'DELETE',
          body: JSON.stringify(discountPin ? { managerPin: discountPin } : {}),
        });
        setMessage(t('cashier.discountRemoved'));
      } else if (discountCode.trim()) {
        // A code is the manager's decision, so it carries the value and the
        // reason and needs no PIN: one authorisation per discount, never two.
        await apiFetch(`/api/orders/${selected.id}/discount`, {
          method: 'POST',
          body: JSON.stringify({ code: discountCode.trim() }),
        });
        setMessage(t('cashier.codeApplied', { code: discountCode.trim().toUpperCase() }));
        setDiscountCode('');
        setCodePreview(null);
      } else {
        const value = Math.round(Number.parseFloat(discountValue) * 100);
        if (!Number.isFinite(value) || value <= 0) {
          setError(t('cashier.enterDiscount'));
          setBusy(false);
          return;
        }
        await apiFetch(`/api/orders/${selected.id}/discount`, {
          method: 'POST',
          body: JSON.stringify({
            kind: discountKind,
            value,
            reason: discountReason,
            ...(discountPin ? { managerPin: discountPin } : {}),
          }),
        });
        setMessage(t('cashier.discountApplied'));
        setDiscountValue('');
        setDiscountReason('');
      }
      setDiscountPin('');
      await reload();
      const refreshed = await apiFetch<{ order: OrderView }>(`/api/orders/${selected.id}`);
      setOrders((current) => current.map((order) => (order.id === refreshed.order.id ? refreshed.order : order)));
    } catch (caught) {
      setError(errorMessage(caught, t, 'cashier.discountFailed'));
    } finally {
      setBusy(false);
    }
  }

  async function applyItemDiscount(remove = false) {
    if (!selected || !selectedItemId) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const url = `/api/orders/${selected.id}/items/${selectedItemId}/discount`;
      if (remove) {
        await apiFetch(url, {
          method: 'DELETE',
          body: JSON.stringify(discountPin ? { managerPin: discountPin } : {}),
        });
        setMessage(t('cashier.itemDiscountRemoved'));
      } else {
        const value = Math.round(Number.parseFloat(discountValue) * 100);
        if (!Number.isFinite(value) || value <= 0) {
          setError(t('cashier.enterDiscount'));
          return;
        }
        await apiFetch(url, {
          method: 'POST',
          body: JSON.stringify({
            kind: discountKind,
            value,
            reason: discountReason,
            ...(discountPin ? { managerPin: discountPin } : {}),
          }),
        });
        setMessage(t('cashier.itemDiscountApplied'));
      }
      const refreshed = await apiFetch<{ order: OrderView }>(`/api/orders/${selected.id}`);
      setOrders((current) => current.map((order) => (order.id === refreshed.order.id ? refreshed.order : order)));
    } catch (caught) {
      setError(errorMessage(caught, t, 'cashier.discountFailed'));
    } finally {
      setBusy(false);
    }
  }

  async function openShift() {
    setBusy(true);
    setError(null);
    try {
      const data = await apiFetch<{ shift: { id: string; openingFloatMinor: number; openedAt: string } }>('/api/shifts', {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          openingFloatMinor: Math.round(Number.parseFloat(floatInput || '0') * 100),
        }),
      });
      setShift(data.shift);
      setMessage(t('cashier.shiftOpened'));
    } catch (caught) {
      setError(errorMessage(caught, t, 'cashier.openFailed'));
    } finally {
      setBusy(false);
    }
  }

  async function closeShift() {
    if (!shift) return;
    setBusy(true);
    setError(null);
    try {
      const data = await apiFetch<{ zReport: Record<string, unknown> }>(`/api/shifts/${shift.id}/close`, {
        method: 'POST',
        body: JSON.stringify({
          countedCashMinor: Math.round(Number.parseFloat(countedInput || '0') * 100),
          managerPin: managerPin || undefined,
        }),
      });
      setZReport(data.zReport);
      setShift(null);
      setMessage(t('cashier.shiftClosed'));
    } catch (caught) {
      setError(errorMessage(caught, t, 'cashier.closeFailed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <LiveRefresh branchId={branchId} fallbackMs={20_000} />

      <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-semibold">{t('cashier.title')}</h1>
            <FullscreenToggle className="text-neutral-500" />
            <MyScreen />
            <Link
              href={`/cashier/new?branch=${branchId}`}
              className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white"
            >
              {t('cashier.newOrder')}
            </Link>
          </div>
          <p className="text-sm text-neutral-500">
            {shift ? t('cashier.shiftOpenSince', { time: formatTime(shift.openedAt) }) : t('cashier.noShift')} · {t('cashier.openOrders', { count: orders.length })}
          </p>
        </div>
        {shift ? (
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-neutral-500">{t('cashier.countedCash')}</span>
              <input
                value={countedInput}
                onChange={(event) => setCountedInput(event.target.value)}
                inputMode="decimal"
                className="w-28 rounded border border-neutral-300 px-2 py-1.5 text-sm"
                placeholder="0.00"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-neutral-500">{t('cashier.managerPin')}</span>
              <PasswordField
                value={managerPin}
                onChange={(event) => setManagerPin(event.target.value)}
                inputMode="numeric"
                autoComplete="off"
                wrapperClassName="inline-block"
                className="w-24 rounded border border-neutral-300 px-2 py-1.5 text-sm"
                placeholder={t('cashier.optional')}
              />
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={closeShift}
              className="rounded-lg bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
            >
              {t('cashier.closeShift')}
            </button>
          </div>
        ) : (
          <div className="flex items-end gap-2">
            <label className="flex flex-col gap-1 text-xs">
              <span className="text-neutral-500">{t('cashier.openingFloat')}</span>
              <input
                value={floatInput}
                onChange={(event) => setFloatInput(event.target.value)}
                inputMode="decimal"
                className="w-28 rounded border border-neutral-300 px-2 py-1.5 text-sm"
              />
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={openShift}
              className="rounded-lg bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
            >
              {t('cashier.openShift')}
            </button>
          </div>
        )}
      </div>

      <div role="tablist" aria-label={t('cashier.modeCashier')} className="flex w-fit gap-1 rounded-xl border border-neutral-200 bg-white p-1">
        {(['CASHIER', 'ONLINE'] as const).map((value) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={mode === value}
            onClick={() => setMode(value)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${
              mode === value ? 'bg-neutral-900 text-white' : 'text-neutral-600 hover:bg-neutral-50'
            }`}
          >
            {value === 'CASHIER' ? t('cashier.modeCashier') : t('cashier.modeOnline')}
            {value === 'ONLINE' && onlineOrders.length > 0 ? (
              <span className={`ms-1.5 rounded-full px-1.5 text-[11px] ${mode === value ? 'bg-white/20' : 'bg-neutral-100'}`}>
                {onlineOrders.length}
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {message ? <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{message}</p> : null}
      {error ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

      {mode === 'ONLINE' ? (
        <section className="rounded-xl border border-neutral-200 bg-white">
          <header className="flex items-center justify-between border-b border-neutral-100 px-3 py-2">
            <span className="text-sm font-semibold">{t('cashier.onlineOrdersTitle')}</span>
            <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-600">
              {onlineOrders.length}
            </span>
          </header>
          <ul className="divide-y divide-neutral-100">
            {onlineOrders.length === 0 ? (
              <li className="px-3 py-8 text-center text-sm text-neutral-400">{t('cashier.nothingToSettle')}</li>
            ) : null}
            {onlineOrders.filter((order) => !scan || String(order.orderNumber).includes(scan)).map((order) => (
              <li key={order.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <span>
                  <span className="block text-sm font-medium">
                    <bdi>#{order.orderNumber}</bdi>
                    {order.customerName ? <span className="text-neutral-500"> · {order.customerName}</span> : null}
                  </span>
                  <span className="block text-xs text-neutral-500">
                    {formatTime(order.createdAt)} · {t(`status.${order.status}` as 'status.PENDING')} ·{' '}
                    {order.paidMinor > 0 ? t('cashier.paidAmount', { amount: formatMoney(order.paidMinor, currency) }) : t('cashier.unpaid')}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedId(order.id)}
                  className="rounded-lg border border-neutral-300 px-2.5 py-1.5 text-xs font-medium"
                >
                  {t('cashier.openOrder')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {mode === 'CASHIER' ? (
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={scan}
          onChange={(event) => setScan(event.target.value.replace(/[^0-9]/g, ''))}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            const match = orders.find((order) => String(order.orderNumber) === scan.trim());
            if (match) setSelectedId(match.id);
          }}
          inputMode="numeric"
          dir="ltr"
          placeholder={t('cashier.scanOrder')}
          className="w-48 rounded-lg border border-neutral-300 px-3 py-1.5 text-sm"
        />
        {scan ? (
          <button type="button" onClick={() => setScan('')} className="text-xs text-neutral-500 underline">
            {t('cashier.clearScan')}
          </button>
        ) : null}
      </div>
      ) : null}

      <div className={mode === 'CASHIER' ? 'grid gap-4 lg:grid-cols-[1fr_20rem]' : 'hidden'}>
        <section className="rounded-xl border border-neutral-200 bg-white">
          <header className="border-b border-neutral-100 px-3 py-2 text-sm font-semibold">{t('cashier.openOrdersTitle')}</header>
          <ul className="divide-y divide-neutral-100">
            {orders.length === 0 ? (
              <li className="px-3 py-8 text-center text-sm text-neutral-400">{t('cashier.nothingToSettle')}</li>
            ) : null}
            {orders.filter((order) => !scan || String(order.orderNumber).includes(scan)).map((order) => (
              <li key={order.id}>
                <button
                  type="button"
                  onClick={() => setSelectedId(order.id)}
                  className={`flex w-full items-center justify-between gap-3 px-3 py-2.5 text-start ${
                    selectedId === order.id ? 'bg-neutral-50' : ''
                  }`}
                >
                  <span>
                    <span className="block text-sm font-medium">
                      <bdi>#{order.orderNumber}</bdi> · {order.tableId ? t('common.table') : t('common.takeaway')}
                    </span>
                    <span className="block text-xs text-neutral-500">
                      {order.items.length} {t('common.items')} · {formatTime(order.createdAt)} · {t(`status.${order.status}` as 'status.PENDING')}
                    </span>
                  </span>
                  <span className="text-end">
                    <span className="block text-sm font-semibold">{formatMoney(order.totalMinor, currency)}</span>
                    <span className="block text-xs text-neutral-500">
                      {order.paidMinor > 0 ? t('cashier.paidAmount', { amount: formatMoney(order.paidMinor, currency) }) : t('cashier.unpaid')}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <aside className="flex flex-col gap-3 rounded-xl border border-neutral-200 bg-white p-4">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-neutral-500">{t('cashier.settle')}</h2>
          {!selected ? (
            <p className="text-sm text-neutral-400">{t('cashier.pickOrder')}</p>
          ) : (
            <>
              <dl className="flex flex-col gap-1 text-sm">
                <div className="flex justify-between">
                  <dt className="text-neutral-500">{t('common.total')}</dt>
                  <dd className="font-medium">{formatMoney(selected.totalMinor, currency)}</dd>
                </div>
                {selected.discountMinor > 0 ? (
                  <div className="flex justify-between">
                    <dt className="text-neutral-500">{t('common.discount')}</dt>
                    <dd>
                      <bdi>-{formatMoney(selected.discountMinor, currency)}</bdi>
                    </dd>
                  </div>
                ) : null}
                <div className="flex justify-between">
                  <dt className="text-neutral-500">{t('common.paid')}</dt>
                  <dd>{formatMoney(selected.paidMinor, currency)}</dd>
                </div>
                <div className="flex justify-between border-t border-neutral-100 pt-1">
                  <dt className="text-neutral-500">{t('common.remaining')}</dt>
                  <dd className="font-semibold">{formatMoney(Math.max(0, remainingMinor), currency)}</dd>
                </div>
              </dl>

              {selected.items.length > 0 ? (
                <div className="rounded-lg border border-neutral-200">
                  <p className="border-b border-neutral-100 px-2 py-1 text-xs font-medium text-neutral-500">
                    {t('cashier.items')}
                  </p>
                  <ul className="max-h-40 overflow-auto">
                    {selected.items.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedItemId(item.id === selectedItemId ? null : item.id)}
                          className={`flex w-full items-center justify-between gap-2 px-2 py-1 text-xs ${
                            item.id === selectedItemId ? 'bg-neutral-900 text-white' : 'hover:bg-neutral-50'
                          }`}
                        >
                          <span className="truncate">
                            {item.quantity}× {locale === 'ar' && item.productNameAr ? item.productNameAr : item.productName}
                          </span>
                          <bdi>
                            {item.discountMinor > 0 ? (
                              <>
                                <span className="line-through opacity-60">{formatMoney(item.lineTotalMinor + item.discountMinor, currency)}</span>{' '}
                                {formatMoney(item.lineTotalMinor, currency)}
                              </>
                            ) : (
                              formatMoney(item.lineTotalMinor, currency)
                            )}
                          </bdi>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className="rounded-lg border border-neutral-200 p-2">
                <p className="mb-1 text-xs font-medium text-neutral-500">{t('cashier.discount')}</p>
                <div className="flex gap-1">
                  {(['PERCENT', 'AMOUNT'] as const).map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => setDiscountKind(kind)}
                      className={`flex-1 rounded-md border px-2 py-1 text-[11px] font-medium ${
                        discountKind === kind ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300'
                      }`}
                    >
                      {kind === 'PERCENT' ? t('cashier.percent') : t('cashier.amount')}
                    </button>
                  ))}
                </div>
                <div className="mt-1 flex gap-1">
                  <input
                    value={discountCode}
                    onChange={(event) => {
                      setDiscountCode(event.target.value.toUpperCase());
                      setCodePreview(null);
                      setCodeError(null);
                    }}
                    onBlur={() => void checkCode()}
                    placeholder={t('cashier.codePlaceholder')}
                    className="min-w-0 flex-1 rounded-md border border-dashed border-neutral-400 px-2 py-1 text-xs uppercase"
                  />
                </div>
                {codePreview ? (
                  <p className="mt-1 rounded bg-emerald-50 px-2 py-1 text-[11px] text-emerald-800">
                    {t('cashier.codeGives', { label: codePreview.label })}
                    {codePreview.remainingUses !== null ? ` · ${t('cashier.codeUsesLeft', { count: codePreview.remainingUses })}` : ''}
                  </p>
                ) : null}
                {codeError ? <p className="mt-1 text-[11px] text-red-600">{codeError}</p> : null}
                <div className="mt-1 flex gap-1">
                  <input
                    value={discountValue}
                    onChange={(event) => setDiscountValue(event.target.value)}
                    inputMode="decimal"
                    placeholder={discountKind === 'PERCENT' ? '%' : currency}
                    className="w-20 rounded-md border border-neutral-300 px-2 py-1 text-xs"
                  />
                  <input
                    value={discountReason}
                    onChange={(event) => setDiscountReason(event.target.value)}
                    placeholder={t('cashier.reason')}
                    className="min-w-0 flex-1 rounded-md border border-neutral-300 px-2 py-1 text-xs"
                  />
                </div>
                <div className="mt-1 flex gap-1">
                  <PasswordField
                    value={discountPin}
                    onChange={(event) => setDiscountPin(event.target.value.replace(/\D/g, ''))}
                    inputMode="numeric"
                    autoComplete="off"
                    disabled={Boolean(discountCode.trim())}
                    placeholder={t('cashier.managerPin')}
                    wrapperClassName="inline-block"
                    className="w-24 rounded-md border border-neutral-300 px-2 py-1 text-xs disabled:bg-neutral-100 disabled:text-neutral-400"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void applyDiscount(false)}
                    className="flex-1 rounded-md border border-neutral-900 bg-neutral-900 px-2 py-1 text-xs font-medium text-white disabled:opacity-50"
                  >
                    {t('cashier.applyDiscount')}
                  </button>
                  <button
                    type="button"
                    disabled={busy || !selectedItemId}
                    onClick={() => void applyItemDiscount(false)}
                    className="rounded-md border border-neutral-300 px-2 py-1 text-xs disabled:opacity-50"
                  >
                    {t('cashier.applyToItem')}
                  </button>
                  {selectedItemId ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void applyItemDiscount(true)}
                      className="rounded-md border border-neutral-300 px-2 py-1 text-xs disabled:opacity-50"
                    >
                      {t('cashier.clearItemDiscount')}
                    </button>
                  ) : null}
                  {selected.discountMinor > 0 ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void applyDiscount(true)}
                      className="rounded-md border border-neutral-300 px-2 py-1 text-xs disabled:opacity-50"
                    >
                      {t('cashier.removeDiscount')}
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="flex gap-1">
                {METHODS.map((entry) => (
                  <button
                    key={entry}
                    type="button"
                    onClick={() => setMethod(entry)}
                    className={`flex-1 rounded-lg border px-2 py-1.5 text-xs font-medium ${
                      method === entry ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300'
                    }`}
                  >
                    {entry}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2">
                <span className="text-xs text-neutral-500">{t('cashier.amountDue')}</span>
                <span className="text-base font-semibold text-neutral-900">
                  <bdi>{formatMoney(remainingMinor, currency)}</bdi>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSplitOpen((open) => !open)}
                className="text-start text-xs text-neutral-600 underline"
              >
                {splitOpen ? t('cashier.payFull') : t('cashier.splitPayment')}
              </button>
              {splitOpen ? (
                <input
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  inputMode="decimal"
                  className="rounded-lg border border-neutral-300 px-3 py-2 text-base"
                  placeholder={t('cashier.partAmount')}
                />
              ) : null}

              {method === 'CASH' ? (
                <div className="flex flex-col gap-1">
                  <label className="flex flex-col gap-0.5 text-[11px] text-neutral-500">
                    {t('cashier.received')}
                    <input
                      value={received}
                      onChange={(event) => setReceived(event.target.value)}
                      inputMode="decimal"
                      className="rounded-lg border border-neutral-300 px-3 py-2 text-base"
                    />
                  </label>
                  {changePreview > 0 ? (
                    <span className="text-xs font-medium text-neutral-700">
                      {t('cashier.change')}: <bdi>{formatMoney(changePreview, currency)}</bdi>
                    </span>
                  ) : null}
                  {changeMinor !== null ? (
                    <span className="text-xs text-green-700">
                      {t('cashier.changeGiven')}: <bdi>{formatMoney(changeMinor, currency)}</bdi>
                    </span>
                  ) : null}
                </div>
              ) : null}

              <button
                type="button"
                disabled={busy || remainingMinor <= 0}
                onClick={takePayment}
                className="rounded-lg bg-neutral-900 px-3 py-2.5 text-sm font-medium text-white disabled:opacity-50"
              >
                {busy ? t('cashier.recording') : t('cashier.recordPayment')}
              </button>

              <button
                type="button"
                onClick={() => setReceipt(selected)}
                className="rounded-lg border border-neutral-300 px-3 py-2 text-sm font-medium"
              >
                {t('cashier.previewReceipt')}
              </button>
            </>
          )}
        </aside>
      </div>

      {receipt ? (
        <Receipt
          receiptHeader={receiptHeader}
          receiptFooter={receiptFooter}
          order={receipt}
          currency={currency}
          paper={paper}
          onPaper={setPaper}
          onClose={() => setReceipt(null)}
        />
      ) : null}

      {zReport ? (
        <section className="rounded-xl border border-neutral-200 bg-white p-4 text-sm">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">{t('cashier.zReport')}</h2>
            <button type="button" className="text-xs underline" onClick={() => setZReport(null)}>
              {t('common.close')}
            </button>
          </div>
          <pre className="mt-2 overflow-x-auto rounded bg-neutral-50 p-3 text-xs">
            {JSON.stringify(zReport, null, 2)}
          </pre>
        </section>
      ) : null}
    </div>
  );
}

function Receipt({
  order,
  currency,
  receiptHeader,
  receiptFooter,
  paper,
  onPaper,
  onClose,
}: {
  order: OrderView;
  currency: string;
  receiptHeader: string;
  receiptFooter: string | null;
  paper: '58' | '80';
  onPaper: (paper: '58' | '80') => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/40 p-4">
      <div className="max-h-[85dvh] w-full max-w-sm overflow-auto rounded-xl bg-white p-4">
        <div className="mb-3 flex items-center justify-between print:hidden">
          <h2 className="text-sm font-semibold">{t('receipt.preview')}</h2>
          <div className="flex gap-2">
            {(['58', '80'] as const).map((width) => (
              <button
                key={width}
                type="button"
                onClick={() => onPaper(width)}
                className={`rounded border px-2 py-1 text-xs ${
                  paper === width ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300'
                }`}
              >
                {width}mm
              </button>
            ))}
            <button type="button" className="rounded border border-neutral-300 px-2 py-1 text-xs" onClick={() => window.print()}>
              {t('common.print')}
            </button>
            <button type="button" className="rounded border border-neutral-300 px-2 py-1 text-xs" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
        <div
          className={`receipt mx-auto bg-white font-mono leading-relaxed text-black ${
            paper === '58' ? 'receipt-58 text-[10px]' : 'text-[11px]'
          }`}
        >
          <p className="text-center text-sm font-bold">{receiptHeader}</p>
          <p className="text-center">{t('receipt.order')} #{order.orderNumber}</p>
          <p className="text-center">{new Date(order.createdAt).toLocaleString('en-GB')}</p>
          <hr className="my-2 border-dashed border-black" />
          {order.items.map((item) => (
            <div key={item.id} className="mb-1">
              <div className="flex justify-between">
                <span>
                  {item.quantity}× {item.productName}
                </span>
                <span>{formatMoney(item.lineTotalMinor, currency)}</span>
              </div>
              {item.modifiers.map((modifier) => (
                <div key={modifier.modifierId} className="ps-3">
                  + {modifier.name}
                </div>
              ))}
              {item.discountMinor > 0 ? (
                <div className="flex justify-between ps-3 text-[11px]">
                  <span>{t('common.discount')}</span>
                  <span>
                    <bdi>-{formatMoney(item.discountMinor, currency)}</bdi>
                  </span>
                </div>
              ) : null}
              {item.notes ? <div className="ps-3 italic">{item.notes}</div> : null}
            </div>
          ))}
          <hr className="my-2 border-dashed border-black" />
          <div className="flex justify-between">
            <span>{t('common.subtotal')}</span>
            <span>{formatMoney(order.subtotalMinor, currency)}</span>
          </div>
          {order.discountMinor > 0 ? (
            <div className="flex justify-between">
              <span>{t('common.discount')}</span>
              <span>
                <bdi>-{formatMoney(order.discountMinor, currency)}</bdi>
              </span>
            </div>
          ) : null}
          {order.serviceChargeMinor > 0 ? (
            <div className="flex justify-between">
              <span>{t('common.service')}</span>
              <span>{formatMoney(order.serviceChargeMinor, currency)}</span>
            </div>
          ) : null}
          {order.taxMinor > 0 ? (
            <div className="flex justify-between">
              <span>{t('common.tax')}</span>
              <span>{formatMoney(order.taxMinor, currency)}</span>
            </div>
          ) : null}
          <div className="mt-1 flex justify-between text-sm font-bold">
            <span>{t('receipt.total')}</span>
            <span>{formatMoney(order.totalMinor, currency)}</span>
          </div>
          <div className="mt-1 flex justify-between">
            <span>{t('common.paid')}</span>
            <span>{formatMoney(order.paidMinor, currency)}</span>
          </div>
          {receiptFooter ? (
            <p className="mt-3 text-center">{receiptFooter}</p>
          ) : (
            <p className="mt-3 text-center">{t('receipt.thankYou')}</p>
          )}
        </div>
      </div>
    </div>
  );
}
