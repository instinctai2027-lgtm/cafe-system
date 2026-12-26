'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { OrderComposer, type ComposerCategory, type SubmitPayload } from '@/components/order-composer';
import { FullscreenToggle } from '@/components/fullscreen-toggle';
import { apiFetch } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';
import { errorMessage } from '@/lib/ui/error-message';
import { formatMoney } from '@/lib/ui/format';
import { CustomerBar, type CustomerSummary } from './customer-bar';
import { MyScreen } from './my-screen';

type Method = 'CASH' | 'CARD' | 'EWALLET' | 'INSTAPAY' | 'WALLET';

const METHODS: Method[] = ['CASH', 'CARD', 'EWALLET', 'INSTAPAY', 'WALLET'];

export interface PosOrderLine {
  id: string;
  orderNumber: number;
  status: string;
  totalMinor: number;
  currency: string;
  placedAt: string;
  customerName: string | null;
}

interface CashMovement {
  id: string;
  kind: 'EXPENSE' | 'WITHDRAWAL' | 'DEPOSIT';
  amountMinor: number;
  reason: string;
  createdAt: string;
}

interface CashSummary {
  openingFloatMinor: number;
  cashSalesMinor: number;
  cashRefundsMinor: number;
  expensesMinor: number;
  withdrawalsMinor: number;
  depositsMinor: number;
  expectedCashMinor: number;
  currency: string;
}

/**
 * The till.
 *
 * One screen does the whole counter sale: the menu on one side, and on the other
 * the customer, the way they are paying, any code or points, and the send button.
 * There is no separate "new order" step - opening the cashier screen is starting
 * an order - and once an order is paid the screen goes back to the menu by itself
 * so the next customer starts on a clean till.
 */
export function PosScreen({
  branches,
  branchId,
  currency,
  taxRateBp,
  serviceChargeBp,
  categories,
  initialOrders,
  onlineOrders,
  shiftId,
  canDiscount,
  canSeeDrawerTotals,
  pointValueMinor,
  maxRedeemBp,
}: {
  branches: { id: string; name: string }[];
  branchId: string;
  currency: string;
  taxRateBp: number;
  serviceChargeBp: number;
  categories: ComposerCategory[];
  initialOrders: PosOrderLine[];
  onlineOrders: PosOrderLine[];
  shiftId: string | null;
  canDiscount: boolean;
  /** Managers and owners may see what the drawer should hold; the counter may not. */
  canSeeDrawerTotals: boolean;
  pointValueMinor: number;
  maxRedeemBp: number;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [tab, setTab] = useState<'TILL' | 'ONLINE'>('TILL');
  const [customer, setCustomer] = useState<CustomerSummary | null>(null);
  const [method, setMethod] = useState<Method | null>(null);
  const [code, setCode] = useState('');
  const [usePoints, setUsePoints] = useState(false);
  // Wallet and InstaPay are the two methods where the customer sends the money
  // themselves, so the till shows them where to send it and waits for a tap that
  // says the money arrived.
  const [detailsShown, setDetailsShown] = useState(false);
  // The order that was just paid stays on the customer screen for its thank-you;
  // clearing the till must not wipe it, so the pointer is held until the next
  // item is rung up.
  const [paidOrderId, setPaidOrderId] = useState<string | null>(null);
  // A ref as well as state: the cart clears in the same tick the order is paid,
  // and the publish effect must not race that clear and wipe the pointer.
  const paidOrderRef = useRef<string | null>(null);
  const [shift, setShift] = useState<string | null>(shiftId);
  const [floatInput, setFloatInput] = useState('0');
  const [openingShift, setOpeningShift] = useState(false);
  const [closing, setClosing] = useState(false);
  const [countedCash, setCountedCash] = useState('');
  const [managerPin, setManagerPin] = useState('');
  const [zReport, setZReport] = useState<{ expectedCashMinor: number; countedCashMinor: number; varianceMinor: number } | null>(null);
  const [cashSummary, setCashSummary] = useState<CashSummary | null>(null);
  const [movements, setMovements] = useState<CashMovement[]>([]);
  const [showDrawer, setShowDrawer] = useState(false);
  const [movementKind, setMovementKind] = useState<'EXPENSE' | 'WITHDRAWAL' | 'DEPOSIT'>('EXPENSE');
  const [movementAmount, setMovementAmount] = useState('');
  const [movementReason, setMovementReason] = useState('');
  const [savingMovement, setSavingMovement] = useState(false);
  const [varianceReason, setVarianceReason] = useState('');
  const [account, setAccount] = useState<{ walletBalanceMinor: number; points: number } | null>(null);
  const [pointsInput, setPointsInput] = useState('');
  const [draft, setDraft] = useState<{
    lineCount: number;
    totalMinor: number;
    subtotalMinor: number;
    serviceChargeMinor: number;
    taxMinor: number;
    items: { name: string; quantity: number; unitMinor: number; lineTotalMinor: number }[];
  }>({ lineCount: 0, totalMinor: 0, subtotalMinor: 0, serviceChargeMinor: 0, taxMinor: 0, items: [] });
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn' | 'error'; text: string } | null>(null);
  // Bumped after a paid order so the customer field remounts empty and the next
  // person's number can be typed straight away.
  const [resetKey, setResetKey] = useState(0);

  // The drawer strip: what the till says should be in the drawer, and every
  // movement that got it there. A failed read must never block a sale.
  const loadCash = useCallback(async () => {
    if (!shift) {
      setMovements([]);
      setCashSummary(null);
      return;
    }
    try {
      const data = await apiFetch<{ movements: CashMovement[]; summary: CashSummary }>(
        `/api/shifts/${shift}/cash-movements`,
      );
      setMovements(data.movements);
      setCashSummary(data.summary);
    } catch {
      // Ignored on purpose: the strip is a reading, not a gate.
    }
  }, [shift]);

  useEffect(() => {
    void loadCash();
  }, [loadCash]);

  // Whatever is in the cart goes to the customer's screen straight away, so the
  // person at the counter watches their order being rung up.
  const needsDetails = method === 'EWALLET' || method === 'INSTAPAY';
  const lastPublished = useRef<string>('');
  useEffect(() => {
    const payload = {
      branchId,
      paymentMode: needsDetails && detailsShown ? method : null,
      draft:
        draft.lineCount === 0
          ? null
          : {
              items: draft.items,
              subtotalMinor: draft.subtotalMinor,
              serviceChargeMinor: draft.serviceChargeMinor,
              taxMinor: draft.taxMinor,
              discountMinor: 0,
              totalMinor: draft.totalMinor,
            },
    };
    // A paid order owns the screen until something new is rung up.
    if (paidOrderRef.current && draft.lineCount === 0) return;
    const key = JSON.stringify(payload);
    // One publish per actual change: adding an item must reach the customer screen
    // at once, and an unchanged cart must not keep re-writing the row.
    if (key === lastPublished.current) return;
    lastPublished.current = key;
    void apiFetch('/api/display/draft', {
      method: 'POST',
      body: JSON.stringify(payload),
    }).catch(() => {});
  }, [branchId, draft, method, needsDetails, detailsShown, paidOrderId]);

  // A finished sale leaves the till clean: no customer, no method, no code.
  useEffect(() => {
    if (draft.lineCount === 0 && notice?.tone === 'ok') {
      setCustomer(null);
      setMethod(null);
      setCode('');
      setUsePoints(false);
    }
  }, [draft.lineCount, notice]);

  // The customer's balance and points, read as soon as they are linked: the till
  // can then say "not enough" before it takes any money.
  useEffect(() => {
    if (draft.lineCount > 0 && paidOrderRef.current) {
      paidOrderRef.current = null;
      setPaidOrderId(null);
    }
  }, [draft.lineCount, paidOrderId]);

  useEffect(() => {
    if (!customer) {
      setAccount(null);
      return;
    }
    let cancelled = false;
    void apiFetch<{ walletBalanceMinor: number; points: number }>(`/api/customers/${customer.id}`)
      .then((data) => {
        if (!cancelled) setAccount({ walletBalanceMinor: data.walletBalanceMinor, points: data.points });
      })
      .catch(() => {
        if (!cancelled) setAccount(null);
      });
    return () => {
      cancelled = true;
    };
  }, [customer]);

  function resetPanel() {
    setCustomer(null);
    setMethod(null);
    setCode('');
    setUsePoints(false);
  }

  async function submit(payload: SubmitPayload) {
    if (!customer) {
      setNotice({ tone: 'error', text: t('customer.required') });
      throw new Error(t('customer.required'));
    }
    if (!method) {
      setNotice({ tone: 'error', text: t('cashier.choosePayment') });
      throw new Error(t('cashier.choosePayment'));
    }
    if ((method === 'EWALLET' || method === 'INSTAPAY') && !detailsShown) {
      setNotice({ tone: 'error', text: t('cashier.showDetailsFirst') });
      throw new Error(t('cashier.showDetailsFirst'));
    }

    setNotice(null);
    try {
      return await sendPaidOrder(payload, customer.id);
    } catch (caught) {
      // Whatever went wrong has to reach the cashier in words they can act on:
      // a missing customer, a price that moved, a wallet that is short.
      setNotice({ tone: 'error', text: errorMessage(caught, t, 'cashier.sendFailed') });
      throw caught;
    }
  }

  async function sendPaidOrder(
    payload: SubmitPayload,
    customerId: string,
  ): Promise<{ status: 'sent'; message: string }> {
    const created = await apiFetch<{ order: { id: string; orderNumber: number; totalMinor: number } }>(
      '/api/orders',
      {
        method: 'POST',
        headers: { 'idempotency-key': crypto.randomUUID() },
        body: JSON.stringify({
          ...payload,
          branchId,
          source: 'POS',
          status: 'SUBMITTED',
          customerId,
        }),
      },
    );

    let dueMinor = created.order.totalMinor;

    if (code.trim()) {
      const discounted = await apiFetch<{ order: { totalMinor: number } }>(
        `/api/orders/${created.order.id}/discount`,
        { method: 'POST', body: JSON.stringify({ code: code.trim() }) },
      );
      dueMinor = discounted.order.totalMinor;
    }

    if (usePoints) {
      const redeemed = await apiFetch<{ appliedMinor: number; dueMinor: number }>(
        `/api/orders/${created.order.id}/points`,
        {
          method: 'POST',
          body: JSON.stringify(
            pointsInput.trim() ? { points: Math.max(1, Math.round(Number(pointsInput))) } : {},
          ),
        },
      );
      dueMinor = redeemed.dueMinor;
    }



    await apiFetch(`/api/orders/${created.order.id}/payments`, {
      method: 'POST',
      headers: { 'idempotency-key': crypto.randomUUID() },
      body: JSON.stringify({
        method,
        amountMinor: dueMinor,
        shiftId: shift ?? null,
      }),
    });

    // The customer walks away with paper: the receipt opens and prints itself.
    window.open(`/print/receipt/${created.order.id}`, '_blank', 'width=420,height=640');
    // The paid order goes to the customer screen and stays for its thank-you. It
    // is published twice on purpose: the cart clears right after this, and the
    // second publish wins any race with that clear.
    paidOrderRef.current = created.order.id;
    setPaidOrderId(created.order.id);
    const publishPaid = () =>
      apiFetch('/api/display/publish', {
        method: 'POST',
        body: JSON.stringify({ branchId, orderId: created.order.id, paymentMode: method }),
      }).catch(() => {});
    void publishPaid();
    setTimeout(() => void publishPaid(), 600);

    setNotice({ tone: 'ok', text: t('cashier.orderPaid', { number: created.order.orderNumber }) });
    // A cash sale changes what should be in the drawer.
    void loadCash();
    resetPanel();
    setDetailsShown(false);
    setResetKey((current) => current + 1);
    router.refresh();
    return { status: 'sent' as const, message: t('cashier.orderPaid', { number: created.order.orderNumber }) };
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-xl font-semibold">{t('cashier.title')}</h1>
          <FullscreenToggle className="text-neutral-500" />
          <MyScreen />
          {branches.length > 1 ? (
            <div className="flex flex-wrap gap-1">
              {branches.map((branch) => (
                <Link
                  key={branch.id}
                  href={`/cashier?branch=${branch.id}`}
                  className={`rounded-lg border px-3 py-2 text-sm ${
                    branch.id === branchId
                      ? 'border-neutral-900 bg-neutral-900 text-white'
                      : 'border-neutral-300 text-neutral-700'
                  }`}
                >
                  {branch.name}
                </Link>
              ))}
            </div>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-neutral-300 p-1">
            <button
              type="button"
              onClick={() => setTab('TILL')}
              className={`rounded-md px-3 py-2 text-sm font-medium ${
                tab === 'TILL' ? 'bg-neutral-900 text-white' : 'text-neutral-600'
              }`}
            >
              {t('cashier.tabTill')}
            </button>
            <button
              type="button"
              onClick={() => setTab('ONLINE')}
              className={`rounded-md px-3 py-2 text-sm font-medium ${
                tab === 'ONLINE' ? 'bg-neutral-900 text-white' : 'text-neutral-600'
              }`}
            >
              {t('cashier.tabOnline')} · {onlineOrders.length}
            </button>
          </div>
          {shift ? (
            <div className="flex items-end gap-1">
              <label className="flex flex-col gap-0.5 text-[10px] text-neutral-500">
                {t('cashier.countedCash')}
                <input
                  className="w-24 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                  inputMode="decimal"
                  value={countedCash}
                  onChange={(event) => setCountedCash(event.target.value)}
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[10px] text-neutral-500">
                {t('cashier.varianceReason')}
                <input
                  className="w-40 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                  value={varianceReason}
                  onChange={(event) => setVarianceReason(event.target.value.slice(0, 280))}
                />
              </label>
              <label className="flex flex-col gap-0.5 text-[10px] text-neutral-500">
                {t('cashier.managerPinIfDiff')}
                <input
                  className="w-20 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                  inputMode="numeric"
                  value={managerPin}
                  onChange={(event) => setManagerPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
                />
              </label>
              <button
                type="button"
                disabled={closing || countedCash === ''}
                onClick={() => {
                  setClosing(true);
                  setNotice(null);
                  void apiFetch<{
                    shift: { expectedCashMinor: number; countedCashMinor: number; varianceMinor: number };
                  }>(`/api/shifts/${shift}/close`, {
                    method: 'POST',
                    body: JSON.stringify({
                      countedCashMinor: Math.max(0, Math.round(Number(countedCash) * 100) || 0),
                      ...(managerPin ? { managerPin } : {}),
                      ...(varianceReason.trim() ? { varianceReason: varianceReason.trim() } : {}),
                    }),
                  })
                    .then((data) => {
                      setZReport(data.shift);
                      setShift(null);
                      setCountedCash('');
                      setManagerPin('');
                      setVarianceReason('');
                      setShowDrawer(false);
                      setMovements([]);
                      setCashSummary(null);
                      setNotice({ tone: 'ok', text: t('cashier.shiftClosed') });
                    })
                    .catch((caught) =>
                      setNotice({ tone: 'error', text: errorMessage(caught, t, 'error.unknown') }),
                    )
                    .finally(() => setClosing(false));
                }}
                className="rounded-md border border-neutral-900 px-3 py-2 text-xs font-medium text-neutral-900 disabled:opacity-50"
              >
                {t('cashier.closeShift')}
              </button>
            </div>
          ) : (
            <div className="flex items-end gap-1">
              <label className="flex flex-col gap-0.5 text-[10px] text-neutral-500">
                {t('cashier.openingFloat')}
                <input
                  className="w-20 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                  inputMode="decimal"
                  value={floatInput}
                  onChange={(event) => setFloatInput(event.target.value)}
                />
              </label>
              <button
                type="button"
                disabled={openingShift}
                onClick={() => {
                  setOpeningShift(true);
                  setNotice(null);
                  void apiFetch<{ shift: { id: string } }>('/api/shifts', {
                    method: 'POST',
                    body: JSON.stringify({
                      branchId,
                      openingFloatMinor: Math.max(0, Math.round(Number(floatInput) * 100) || 0),
                    }),
                  })
                    .then((data) => setShift(data.shift.id))
                    .catch((caught) =>
                      setNotice({ tone: 'error', text: errorMessage(caught, t, 'error.unknown') }),
                    )
                    .finally(() => setOpeningShift(false));
                }}
                className="rounded-md bg-neutral-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-50"
              >
                {t('cashier.openShift')}
              </button>
            </div>
          )}
        </div>
      </div>

      {shift ? (
        <div className="rounded-xl border border-neutral-200 bg-white px-3 py-2 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-neutral-500">
                {t('cashier.drawer')}
              </span>
              {canSeeDrawerTotals ? (
                <>
                  <span>
                    {t('cashier.expectedNow')}:{' '}
                    <bdi className="font-semibold">{formatMoney(cashSummary?.expectedCashMinor ?? 0, currency)}</bdi>
                  </span>
                  {cashSummary ? (
                    <span className="text-[11px] text-neutral-500">
                      {t('cashier.cashBreakdown', {
                        // Each amount is isolated left to right: inside an Arabic
                        // sentence the bidi algorithm otherwise puts the currency
                        // before the number and the line reads backwards.
                        sales: `\u2066${formatMoney(cashSummary.cashSalesMinor, currency)}\u2069`,
                        deposits: `\u2066${formatMoney(cashSummary.depositsMinor, currency)}\u2069`,
                        expenses: `\u2066${formatMoney(cashSummary.expensesMinor, currency)}\u2069`,
                        withdrawals: `\u2066${formatMoney(cashSummary.withdrawalsMinor, currency)}\u2069`,
                      })}
                    </span>
                  ) : null}
                </>
              ) : (
                // The counter records movements and counts the drawer without
                // being told the answer first.
                <span className="text-[11px] text-neutral-500">{t('cashier.countBlindHint')}</span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowDrawer((current) => !current)}
              className="rounded-md border border-neutral-300 px-2.5 py-1 text-xs font-medium text-neutral-700"
            >
              {t('cashier.cashMovements')} · {movements.length}
            </button>
          </div>

          {showDrawer ? (
            <div className="mt-2 space-y-2">
              {movements.length === 0 ? (
                <p className="text-xs text-neutral-500">{t('cashier.noMovements')}</p>
              ) : (
                <ul className="divide-y divide-neutral-100 text-xs">
                  {movements.map((movement) => (
                    <li key={movement.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1">
                      <span className="text-neutral-500">
                        {new Date(movement.createdAt).toLocaleTimeString(undefined, {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      <span className="font-medium">
                        {movement.kind === 'EXPENSE'
                          ? t('cashier.movementExpense')
                          : movement.kind === 'WITHDRAWAL'
                            ? t('cashier.movementWithdrawal')
                            : t('cashier.movementDeposit')}
                      </span>
                      <span className="text-neutral-600">{movement.reason}</span>
                      <bdi className={movement.kind === 'DEPOSIT' ? 'text-green-700' : 'text-red-700'}>
                        {movement.kind === 'DEPOSIT' ? '+' : '−'}
                        {formatMoney(movement.amountMinor, currency)}
                      </bdi>
                    </li>
                  ))}
                </ul>
              )}

              <div className="flex flex-wrap items-end gap-2">
                <label className="flex flex-col gap-0.5 text-[10px] text-neutral-500">
                  {t('cashier.cashMovements')}
                  <select
                    value={movementKind}
                    onChange={(event) =>
                      setMovementKind(event.target.value as 'EXPENSE' | 'WITHDRAWAL' | 'DEPOSIT')
                    }
                    className="rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                  >
                    <option value="EXPENSE">{t('cashier.movementExpense')}</option>
                    <option value="WITHDRAWAL">{t('cashier.movementWithdrawal')}</option>
                    <option value="DEPOSIT">{t('cashier.movementDeposit')}</option>
                  </select>
                </label>
                <label className="flex flex-col gap-0.5 text-[10px] text-neutral-500">
                  {t('cashier.movementAmount')}
                  <input
                    className="w-24 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                    inputMode="decimal"
                    value={movementAmount}
                    onChange={(event) => setMovementAmount(event.target.value)}
                  />
                </label>
                <label className="flex flex-col gap-0.5 text-[10px] text-neutral-500">
                  {t('cashier.movementReason')}
                  <input
                    className="w-48 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                    value={movementReason}
                    onChange={(event) => setMovementReason(event.target.value.slice(0, 280))}
                  />
                </label>
                <button
                  type="button"
                  disabled={savingMovement || movementAmount === '' || movementReason.trim().length < 3}
                  onClick={() => {
                    const amountMinor = Math.round(Number(movementAmount) * 100) || 0;
                    if (amountMinor <= 0) return;
                    setSavingMovement(true);
                    setNotice(null);
                    void apiFetch<{ movements: CashMovement[]; summary: CashSummary }>(
                      `/api/shifts/${shift}/cash-movements`,
                      {
                        method: 'POST',
                        body: JSON.stringify({ kind: movementKind, amountMinor, reason: movementReason.trim() }),
                      },
                    )
                      .then((data) => {
                        setMovements(data.movements);
                        setCashSummary(data.summary);
                        setMovementAmount('');
                        setMovementReason('');
                        setNotice({ tone: 'ok', text: t('cashier.movementSaved') });
                      })
                      .catch((caught) =>
                        setNotice({ tone: 'error', text: errorMessage(caught, t, 'error.unknown') }),
                      )
                      .finally(() => setSavingMovement(false));
                  }}
                  className="rounded-md border border-neutral-900 px-3 py-1.5 text-xs font-medium text-neutral-900 disabled:opacity-50"
                >
                  {t('cashier.addMovement')}
                </button>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {zReport ? (
        <div className="rounded-xl border border-neutral-200 bg-white p-3 text-sm">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-neutral-500">
            {t('cashier.zReport')}
          </p>
          <div className="flex flex-wrap gap-4">
            {canSeeDrawerTotals ? (
              <span>
                {t('cashier.expectedCash')}: <bdi>{formatMoney(zReport.expectedCashMinor, currency)}</bdi>
              </span>
            ) : null}
            <span>
              {t('cashier.countedCash')}: <bdi>{formatMoney(zReport.countedCashMinor, currency)}</bdi>
            </span>
            {canSeeDrawerTotals ? (
              <span className={zReport.varianceMinor === 0 ? 'text-emerald-700' : 'text-red-700'}>
                {t('cashier.variance')}: <bdi>{formatMoney(zReport.varianceMinor, currency)}</bdi>
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {notice ? (
        <p
          className={`rounded-lg px-3 py-2 text-sm ${
            notice.tone === 'ok'
              ? 'bg-emerald-50 text-emerald-900'
              : notice.tone === 'warn'
                ? 'bg-amber-50 text-amber-900'
                : 'bg-red-50 text-red-700'
          }`}
        >
          {notice.text}
        </p>
      ) : null}

      {tab === 'ONLINE' ? (
        <OnlineOrders orders={onlineOrders} currency={currency} />
      ) : (
        <OrderComposer
          categories={categories}
          currency={currency}
          taxRateBp={taxRateBp}
          serviceChargeBp={serviceChargeBp}
          serviceTypes={['TAKEAWAY']}
          showImages={false}
          showAllTab
          submitLabel={needsDetails ? t('cashier.markPaid') : t('cashier.sendOrder')}
          onSubmit={submit}
          onDraftChange={setDraft}
          panelTop={
            <div className="flex flex-col gap-3 border-b border-neutral-100 pb-3">
              <CustomerBar key={resetKey} value={customer} onChange={setCustomer} />

              <div>
                <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                  {t('cashier.payment')}
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {METHODS.map((entry) => (
                    <button
                      key={entry}
                      type="button"
                      onClick={() => {
                        setMethod(entry);
                        setDetailsShown(false);
                      }}
                      className={`rounded-lg border px-3 py-2.5 text-sm font-medium ${
                        method === entry
                          ? 'border-neutral-900 bg-neutral-900 text-white'
                          : 'border-neutral-300 text-neutral-700'
                      }`}
                    >
                      {t(`payment.${entry}` as Parameters<typeof t>[0])}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex flex-col gap-1 text-xs">
                <span className="text-neutral-500">{t('cashier.discountCode')}</span>
                <input
                  className="rounded-md border border-neutral-300 px-2 py-2 text-sm"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  placeholder={canDiscount ? t('cashier.discountHint') : t('cashier.discountLocked')}
                  disabled={!canDiscount}
                />
              </label>

              {needsDetails ? (
                <button
                  type="button"
                  onClick={() => setDetailsShown(true)}
                  className={`rounded-lg px-3 py-2.5 text-sm font-medium ${
                    detailsShown ? 'bg-emerald-600 text-white' : 'bg-neutral-900 text-white'
                  }`}
                >
                  {detailsShown ? t('cashier.detailsOnScreen') : t('cashier.showPaymentDetails')}
                </button>
              ) : null}

              {pointValueMinor > 0 && maxRedeemBp > 0 ? (
                <div className="flex flex-col gap-1">
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="h-4 w-4"
                      checked={usePoints}
                      onChange={(event) => setUsePoints(event.target.checked)}
                    />
                    <span>{t('cashier.usePoints')}</span>
                  </label>
                  {usePoints ? (
                    <div className="flex items-end gap-2">
                      <input
                        className="w-24 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                        inputMode="numeric"
                        value={pointsInput}
                        onChange={(event) => setPointsInput(event.target.value.replace(/\D/g, '').slice(0, 7))}
                        placeholder={t('cashier.pointsCount')}
                      />
                      <span className="text-xs text-neutral-500">
                        {t('cashier.pointsAvailable', { count: account?.points ?? 0 })}
                      </span>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {method === 'WALLET' ? (
                <p className="text-xs text-neutral-600">
                  {t('cashier.walletBalance', { amount: formatMoney(account?.walletBalanceMinor ?? 0, currency) })}
                  {(account?.walletBalanceMinor ?? 0) < draft.totalMinor ? (
                    <span className="ms-1 text-red-600">
                      {t('cashier.walletShort', {
                        needed: formatMoney(draft.totalMinor - (account?.walletBalanceMinor ?? 0), currency),
                      })}
                    </span>
                  ) : null}
                </p>
              ) : null}

              <p className="text-xs text-neutral-500">
                {t('cashier.due')} <bdi>{formatMoney(draft.totalMinor, currency)}</bdi>
              </p>
            </div>
          }
        />
      )}
    </div>
  );
}

function OnlineOrders({ orders, currency }: { orders: PosOrderLine[]; currency: string }) {
  const { t } = useI18n();
  if (orders.length === 0) {
    return <p className="rounded-xl border border-neutral-200 bg-white p-6 text-sm text-neutral-500">{t('cashier.noOnline')}</p>;
  }
  return (
    <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {orders.map((order) => (
        <li key={order.id} className="rounded-xl border border-neutral-200 bg-white p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold">#{order.orderNumber}</span>
            <span className="text-xs text-neutral-500">{order.status}</span>
          </div>
          <p className="mt-1 text-sm text-neutral-600">{order.customerName ?? '-'}</p>
          <p className="text-sm font-medium">{formatMoney(order.totalMinor, currency)}</p>
        </li>
      ))}
    </ul>
  );
}
