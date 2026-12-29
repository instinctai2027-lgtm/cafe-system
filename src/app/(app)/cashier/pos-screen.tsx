'use client';

import { createRequestKeys } from '@/lib/request-key';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { OrderComposer, type ComposerCategory, type ComposerGroup, type SubmitPayload } from '@/components/order-composer';
import type { OrderView } from '@/server/services/order-view';
import { FullscreenToggle } from '@/components/fullscreen-toggle';
import { OrderAlerts } from '@/components/order-alerts';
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
  pointValueMinor: number;
  maxRedeemBp: number;
}) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [keys] = useState(createRequestKeys);
  const [tab, setTab] = useState<'TILL' | 'OPEN' | 'ONLINE'>('TILL');
  const [customer, setCustomer] = useState<CustomerSummary | null>(null);
  const [method, setMethod] = useState<Method | null>(null);
  const [code, setCode] = useState('');
  /**
   * The code the till checked, and what it takes off. The server prices the sale
   * again when it is sent; this is what the cashier and the customer are told
   * before they pay, and the two are compared afterwards.
   */
  const [codePreview, setCodePreview] = useState<{ code: string; appliesMinor: number; label: string } | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [codeBusy, setCodeBusy] = useState(false);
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
  // Kept for the drawer panel: the value is read there, the setter here.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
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
  /**
   * The orders that are already in the system and not settled yet.
   *
   * A customer adds a coffee after the order went to the bar; the cashier opens
   * the order here, changes the quantities and saves. The order keeps its number.
   */
  const [openOrders, setOpenOrders] = useState<PosOrderLine[]>(initialOrders);
  /**
   * A paid order is still an order the customer can change ("one more coffee"),
   * so the panel can also list what has already been paid. It is a separate
   * filter rather than one long list, because a paid order is not work waiting.
   */
  const [orderFilter, setOrderFilter] = useState<'OPEN' | 'PAID'>('OPEN');
  const [paidOrders, setPaidOrders] = useState<OrderView[] | null>(null);
  /** The receipt in the cashier's hand: scanning it is what hands the order over. */
  const [deliverCode, setDeliverCode] = useState('');
  const [delivering, setDelivering] = useState(false);
  const [openOrder, setOpenOrder] = useState<OrderView | null>(null);
  const [openOrderId, setOpenOrderId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [editQty, setEditQty] = useState<Record<string, number>>({});
  /**
   * Items the cashier adds while editing a bill.
   *
   * The edit screen used to change quantities only, so adding a coffee to a
   * table's bill meant cancelling and re-ringing the whole order. A new line is
   * sent with the rest, and the server prices the whole bill again.
   */
  const [editAdd, setEditAdd] = useState<
    { productId: string; name: string; quantity: number; modifierIds: string[]; groups: ComposerGroup[] }[]
  >([]);
  const [editPick, setEditPick] = useState<{ productId: string; modifierIds: string[] }>({
    productId: '',
    modifierIds: [],
  });
  const [savingEdit, setSavingEdit] = useState(false);
  /**
   * Approval for an edit that gives money back.
   *
   * Shrinking a bill that was already paid hands cash to the customer, so the
   * server asks for a manager PIN. The field is always visible in the edit panel:
   * a cashier who does not need it leaves it empty, and the notice says what is
   * missing when one is required.
   */
  const [editPin, setEditPin] = useState('');
  /**
   * Bills the server said are still open when the drawer was counted.
   *
   * Closing over them is allowed, but only after the cashier has been shown what
   * is still owed, so the list comes back from the refusal and the button turns
   * into the deliberate second request.
   */
  const [openBillsAtClose, setOpenBillsAtClose] = useState<
    { orderNumber: number; dueMinor: number }[] | null
  >(null);
  const [editReason, setEditReason] = useState('');

  /** The reason a code was refused, in the cashier's language. */
  function codeRefusal(caught: unknown): string {
    const field = (caught as { details?: { field?: string }[] }).details?.[0]?.field;
    const keys: Record<string, Parameters<typeof t>[0]> = {
      DISCOUNT_NOT_FOUND: 'cashier.codeNotFound',
      DISCOUNT_EXPIRED: 'cashier.codeExpired',
      DISCOUNT_USED: 'cashier.codeUsed',
      DISCOUNT_REVOKED: 'cashier.codeRevoked',
      DISCOUNT_BRANCH: 'cashier.codeOtherBranch',
    };
    const key = field ? keys[field] : undefined;
    return key ? t(key) : errorMessage(caught, t, 'error.unknown');
  }

  async function applyCode(): Promise<void> {
    const wanted = code.trim().toUpperCase();
    if (!wanted) return;
    setCodeBusy(true);
    setCodeError(null);
    try {
      const data = await apiFetch<{ preview: { code: string; appliesMinor: number | null; label: string } }>(
        '/api/discount-codes/lookup',
        { method: 'POST', body: JSON.stringify({ code: wanted, subtotalMinor: draft.subtotalMinor }) },
      );
      setCodePreview({
        code: data.preview.code,
        appliesMinor: data.preview.appliesMinor ?? 0,
        label: data.preview.label,
      });
      setCode(data.preview.code);
    } catch (caught) {
      setCodePreview(null);
      setCodeError(codeRefusal(caught));
    } finally {
      setCodeBusy(false);
    }
  }

  // What the customer is about to pay: the discount the till checked, then the
  // points, capped the same way the server caps them.
  const previewDiscountMinor = codePreview?.appliesMinor ?? 0;
  const afterDiscountMinor = Math.max(0, draft.totalMinor - previewDiscountMinor);
  const wantedPoints = usePoints ? Math.max(0, Number(pointsInput) || 0) : 0;
  const pointsCapMinor = Math.floor((afterDiscountMinor * maxRedeemBp) / 10_000);
  const previewPointsMinor =
    pointValueMinor > 0 ? Math.min(wantedPoints * pointValueMinor, pointsCapMinor, afterDiscountMinor) : 0;
  const duePreviewMinor = Math.max(0, afterDiscountMinor - previewPointsMinor);

  async function loadPaidOrders() {
    setOrderFilter('PAID');
    setPaidOrders(null);
    try {
      const data = await apiFetch<{ orders: OrderView[] }>(
        `/api/orders?branchId=${branchId}&status=PAID&limit=20`,
      );
      setPaidOrders(data.orders);
    } catch (caught) {
      setPaidOrders([]);
      setNotice({ tone: 'error', text: errorMessage(caught, t, 'error.unknown') });
    }
  }

  async function deliverByScan() {
    const code = deliverCode.trim();
    if (!code) return;
    setDelivering(true);
    setNotice(null);
    try {
      const data = await apiFetch<{ order: OrderView; via: 'number' | 'token' }>(
        '/api/orders/scan-deliver',
        { method: 'POST', body: JSON.stringify({ branchId, code }) },
      );
      setNotice({
        tone: 'ok',
        text: t('cashier.delivered', { number: String(data.order.orderNumber) }),
      });
      setDeliverCode('');
      setOpenOrders((current) => current.filter((order) => order.id !== data.order.id));
      if (openOrder?.id === data.order.id) setOpenOrder(data.order);
      router.refresh();
    } catch (caught) {
      setNotice({ tone: 'error', text: errorMessage(caught, t, 'cashier.deliverFailed') });
    } finally {
      setDelivering(false);
    }
  }

  async function pickOrder(orderId: string) {
    setOpenOrderId(orderId);
    setEditing(false);
    setEditQty({});
    try {
      const data = await apiFetch<{ order: OrderView }>(`/api/orders/${orderId}`);
      setOpenOrder(data.order);
    } catch (caught) {
      setNotice({ tone: 'error', text: errorMessage(caught, t, 'error.unknown') });
    }
  }

  /**
   * The orders register links here with an order: open it straight away, so
   * "Edit" on that screen lands on the bill and not on an empty till.
   */
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get('order');
    if (!wanted) return;
    // The bill lives on the orders tab, so land there as well as opening it.
    setTab('OPEN');
    void pickOrder(wanted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function saveEdit() {
    if (!openOrder) return;
    const items = openOrder.items
      .map((item) => ({ item, quantity: editQty[item.id] ?? item.quantity }))
      .filter((entry) => entry.quantity > 0)
      .map((entry) => ({
        productId: entry.item.productId,
        quantity: entry.quantity,
        modifierIds: entry.item.modifiers.map((modifier) => modifier.modifierId),
        notes: entry.item.notes,
      }));
    for (const line of editAdd) {
      if (line.quantity > 0) {
        items.push({
          productId: line.productId,
          quantity: line.quantity,
          modifierIds: line.modifierIds,
          notes: null,
        });
      }
    }
    if (items.length === 0) {
      setNotice({ tone: 'error', text: t('cashier.editNeedsLine') });
      return;
    }
    setSavingEdit(true);
    setNotice(null);
    try {
      const data = await apiFetch<{
        order: OrderView;
        refundedMinor: number;
        balanceDueMinor: number;
      }>(`/api/orders/${openOrder.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          items,
          version: openOrder.version,
          ...(editPin ? { managerPin: editPin } : {}),
          ...(editReason.trim() ? { refundReason: editReason.trim() } : {}),
        }),
      });
      setOpenOrder(data.order);
      setOpenOrders((current) =>
        current.map((order) =>
          order.id === data.order.id ? { ...order, totalMinor: data.order.totalMinor } : order,
        ),
      );
      // The paid list keeps whole orders, so it takes the fresh one as it is.
      setPaidOrders((current) =>
        current ? current.map((order) => (order.id === data.order.id ? data.order : order)) : current,
      );
      setEditing(false);
      setEditQty({});
      setEditAdd([]);
      setEditPick({ productId: '', modifierIds: [] });
      setEditPin('');
      setEditReason('');
      const parts = [t('cashier.editSaved', { amount: formatMoney(data.order.totalMinor, currency) })];
      if (data.refundedMinor > 0) {
        parts.push(t('cashier.editRefunded', { amount: formatMoney(data.refundedMinor, currency) }));
      }
      if (data.balanceDueMinor > 0) {
        parts.push(t('cashier.editDue', { amount: formatMoney(data.balanceDueMinor, currency) }));
      }
      setNotice({ tone: 'ok', text: parts.join(' · ') });
    } catch (caught) {
      setNotice({ tone: 'error', text: errorMessage(caught, t, 'cashier.editFailed') });
    } finally {
      setSavingEdit(false);
    }
  }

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
    // The key stays until the sale is paid, so pressing again after a failed
    // step continues the same order instead of opening a second one.
    const signature = JSON.stringify([customerId, payload]);
    const created = await apiFetch<{
      order: { id: string; orderNumber: number; totalMinor: number; discountMinor: number; paidMinor: number };
    }>(
      '/api/orders',
      {
        method: 'POST',
        headers: { 'idempotency-key': keys.keyFor(signature) },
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

    const alreadyDiscounted = created.order.discountMinor > 0;

    if (code.trim() && !alreadyDiscounted) {
      const discounted = await apiFetch<{ order: { totalMinor: number } }>(
        `/api/orders/${created.order.id}/discount`,
        { method: 'POST', body: JSON.stringify({ code: code.trim() }) },
      );
      dueMinor = discounted.order.totalMinor;
    }

    if (usePoints && !alreadyDiscounted) {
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



    dueMinor -= created.order.paidMinor;
    if (dueMinor > 0) {
      const payKey = `pay:${created.order.id}:${method}:${dueMinor}`;
      await apiFetch(`/api/orders/${created.order.id}/payments`, {
        method: 'POST',
        headers: { 'idempotency-key': keys.keyFor(payKey) },
        body: JSON.stringify({
          method,
          amountMinor: dueMinor,
          shiftId: shift ?? null,
        }),
      });
      keys.done(payKey);
    }
    keys.done(signature);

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
          {/* The counter is told when an order is sent, not left to notice it. */}
          <OrderAlerts
            branchId={branchId}
            screen="till"
            orders={openOrders.map((order) => ({ id: order.id, orderNumber: order.orderNumber, status: order.status }))}
            announce={['SUBMITTED']}
          />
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
              onClick={() => setTab('OPEN')}
              className={`rounded-md px-3 py-2 text-sm font-medium ${
                tab === 'OPEN' ? 'bg-neutral-900 text-white' : 'text-neutral-600'
              }`}
            >
              {t('cashier.tabOpen')} · {openOrders.length}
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
                onClick={() => setShowDrawer((current) => !current)}
                className="rounded-md border border-neutral-300 px-2.5 py-2 text-xs font-medium text-neutral-700"
              >
                {t('cashier.cashMovements')} · {movements.length}
              </button>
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
                      // Closing over open bills needs a written reason and a
                      // manager PIN, which the server checks.
                      ...(openBillsAtClose && varianceReason.trim()
                        ? { overrideReason: varianceReason.trim() }
                        : {}),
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
                      setOpenBillsAtClose(null);
                      setNotice({ tone: 'ok', text: t('cashier.shiftClosed') });
                    })
                    .catch((caught) => {
                      const detail = (caught as { details?: { field?: string; openOrders?: unknown }[] })
                        .details?.[0];
                      if (detail?.field === 'openOrders' && Array.isArray(detail.openOrders)) {
                        setOpenBillsAtClose(
                          detail.openOrders as { orderNumber: number; dueMinor: number }[],
                        );
                        setNotice({
                          tone: 'error',
                          text: t('cashier.openBillsBeforeClose', {
                            count: String(detail.openOrders.length),
                          }),
                        });
                        return;
                      }
                      setNotice({ tone: 'error', text: errorMessage(caught, t, 'error.unknown') });
                    })
                    .finally(() => setClosing(false));
                }}
                className="rounded-md border border-neutral-900 px-3 py-2 text-xs font-medium text-neutral-900 disabled:opacity-50"
              >
                {openBillsAtClose ? t('cashier.closeAnyway') : t('cashier.closeShift')}
              </button>
              {openBillsAtClose ? (
                <ul className="mt-1 flex flex-col gap-0.5 text-[11px] text-red-600">
                  {openBillsAtClose.map((bill) => (
                    <li key={bill.orderNumber}>
                      #{bill.orderNumber} · {formatMoney(bill.dueMinor, currency)}
                    </li>
                  ))}
                </ul>
              ) : null}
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

      {shift && showDrawer ? (
        <div className="rounded-xl border border-neutral-200 bg-white px-3 py-2 text-sm">
          {movements.length === 0 ? (
            <p className="text-xs text-neutral-500">{t('cashier.noMovements')}</p>
          ) : (
            <ul className="divide-y divide-neutral-100 text-xs">
              {movements.map((movement) => (
                <li key={movement.id} className="flex items-baseline justify-between gap-3 py-1.5">
                  <span>
                    <span className="font-medium">
                      {movement.kind === 'EXPENSE'
                        ? t('cashier.movementExpense')
                        : movement.kind === 'WITHDRAWAL'
                          ? t('cashier.movementWithdrawal')
                          : t('cashier.movementDeposit')}
                    </span>
                    <span className="text-neutral-600"> · {movement.reason}</span>
                    <span className="ms-2 text-[10px] text-neutral-400">
                      {new Date(movement.createdAt).toLocaleTimeString('en-GB', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </span>
                  <bdi className={movement.kind === 'DEPOSIT' ? 'text-green-700' : 'text-red-700'}>
                    {movement.kind === 'DEPOSIT' ? '+' : '−'}
                    {formatMoney(movement.amountMinor, currency)}
                  </bdi>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-2 flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-0.5 text-[10px] text-neutral-500">
              {t('cashier.cashMovements')}
              <select
                value={movementKind}
                onChange={(event) => setMovementKind(event.target.value as 'EXPENSE' | 'WITHDRAWAL' | 'DEPOSIT')}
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
                void apiFetch<{ movements: CashMovement[]; summary: CashSummary | null }>(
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
                  .catch((caught) => setNotice({ tone: 'error', text: errorMessage(caught, t, 'error.unknown') }))
                  .finally(() => setSavingMovement(false));
              }}
              className="rounded-md border border-neutral-900 px-3 py-1.5 text-xs font-medium text-neutral-900 disabled:opacity-50"
            >
              {t('cashier.addMovement')}
            </button>
          </div>
        </div>
      ) : null}

      {zReport ? (
        <div className="rounded-xl border border-neutral-200 bg-white p-3 text-sm">
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-neutral-500">
            {t('cashier.zReport')}
          </p>
          <div className="flex flex-wrap gap-4">
            <span>
              {t('cashier.expectedCash')}: <bdi>{formatMoney(zReport.expectedCashMinor, currency)}</bdi>
            </span>
            <span>
              {t('cashier.countedCash')}: <bdi>{formatMoney(zReport.countedCashMinor, currency)}</bdi>
            </span>
            <span className={zReport.varianceMinor === 0 ? 'text-emerald-700' : 'text-red-700'}>
              {t('cashier.variance')}: <bdi>{formatMoney(zReport.varianceMinor, currency)}</bdi>
            </span>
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

      {tab === 'OPEN' ? (
        <section className="grid gap-4 lg:grid-cols-[1fr_24rem]">
          <div className="rounded-xl border border-neutral-200 bg-white">
            <header className="flex items-center justify-between gap-2 border-b border-neutral-100 px-3 py-2">
              <span className="text-sm font-semibold">{t('cashier.openOrdersTitle')}</span>
              <span className="flex items-center gap-1">
                <input
                  value={deliverCode}
                  onChange={(event) => setDeliverCode(event.target.value.slice(0, 120))}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter') return;
                    event.preventDefault();
                    void deliverByScan();
                  }}
                  disabled={delivering}
                  dir="ltr"
                  placeholder={t('cashier.scanToDeliver')}
                  className="w-36 rounded border border-neutral-300 px-2 py-1 text-xs"
                />
                <button
                  type="button"
                  onClick={() => setOrderFilter('OPEN')}
                  className={`rounded px-2 py-1 text-xs ${
                    orderFilter === 'OPEN' ? 'bg-neutral-900 text-white' : 'border border-neutral-300'
                  }`}
                >
                  {t('cashier.filterOpen')}
                </button>
                <button
                  type="button"
                  onClick={() => void loadPaidOrders()}
                  className={`rounded px-2 py-1 text-xs ${
                    orderFilter === 'PAID' ? 'bg-neutral-900 text-white' : 'border border-neutral-300'
                  }`}
                >
                  {t('cashier.filterPaid')}
                </button>
              </span>
            </header>
            <ul className="divide-y divide-neutral-100">
              {orderFilter === 'OPEN' && openOrders.length === 0 ? (
                <li className="px-3 py-8 text-center text-sm text-neutral-400">{t('cashier.nothingToSettle')}</li>
              ) : null}
              {orderFilter === 'PAID' && paidOrders !== null && paidOrders.length === 0 ? (
                <li className="px-3 py-8 text-center text-sm text-neutral-400">{t('cashier.noPaidOrders')}</li>
              ) : null}
              {(orderFilter === 'OPEN' ? openOrders : (paidOrders ?? [])).map((order) => (
                <li key={order.id}>
                  <button
                    type="button"
                    onClick={() => void pickOrder(order.id)}
                    className={`flex w-full items-center justify-between gap-3 px-3 py-2.5 text-start ${
                      openOrderId === order.id ? 'bg-neutral-50' : ''
                    }`}
                  >
                    <span className="text-sm font-medium">
                      <bdi>#{order.orderNumber}</bdi>
                    </span>
                    <span className="text-sm font-semibold">{formatMoney(order.totalMinor, currency)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <aside className="flex flex-col gap-2 rounded-xl border border-neutral-200 bg-white p-3">
            {!openOrder ? (
              <p className="text-sm text-neutral-400">{t('cashier.pickOrder')}</p>
            ) : (
              <>
                <div className="flex items-baseline justify-between">
                  <h2 className="text-sm font-semibold">
                    <bdi>#{openOrder.orderNumber}</bdi>
                    {openOrder.editCount > 0 ? (
                      <span className="ms-1 text-xs font-normal text-amber-700">({t('cashier.edited')})</span>
                    ) : null}
                  </h2>
                  <span className="text-sm font-semibold">{formatMoney(openOrder.totalMinor, currency)}</span>
                </div>
                <ul className="flex flex-col gap-1">
                  {openOrder.items.map((item) => (
                    <li key={item.id} className="flex items-center justify-between gap-2 text-sm">
                      <span className="truncate">
                        {locale === 'ar' && item.productNameAr ? item.productNameAr : item.productName}
                      </span>
                      {editing ? (
                        <span className="flex items-center gap-1">
                          <button
                            type="button"
                            aria-label="-"
                            onClick={() =>
                              setEditQty((current) => ({
                                ...current,
                                [item.id]: Math.max(0, (current[item.id] ?? item.quantity) - 1),
                              }))
                            }
                            className="h-6 w-6 rounded border border-neutral-300"
                          >
                            −
                          </button>
                          <span className="w-6 text-center text-sm">{editQty[item.id] ?? item.quantity}</span>
                          <button
                            type="button"
                            aria-label="+"
                            onClick={() =>
                              setEditQty((current) => ({
                                ...current,
                                [item.id]: Math.min(50, (current[item.id] ?? item.quantity) + 1),
                              }))
                            }
                            className="h-6 w-6 rounded border border-neutral-300"
                          >
                            +
                          </button>
                        </span>
                      ) : (
                        <bdi>
                          {item.quantity}× {formatMoney(item.lineTotalMinor, currency)}
                        </bdi>
                      )}
                    </li>
                  ))}
                </ul>
                {openOrder.status !== 'CANCELLED' && openOrder.status !== 'VOID' ? (
                  editing ? (
                    <div className="flex flex-col gap-2">
                    <div className="flex flex-col gap-1.5 rounded-lg bg-neutral-50 p-2">
                      <span className="text-xs text-neutral-600">{t('cashier.addItem')}</span>
                      <div className="flex items-center gap-1">
                        <select
                          value={editPick.productId}
                          onChange={(event) => {
                            const productId = event.target.value;
                            const product = categories
                              .flatMap((category) => category.products)
                              .find((entry) => entry.id === productId);
                            const modifierIds = (product?.modifierGroups ?? []).flatMap((group) =>
                              group.modifiers.filter((modifier) => modifier.isDefault).map((modifier) => modifier.id),
                            );
                            setEditPick({ productId, modifierIds });
                          }}
                          className="flex-1 rounded-md border border-neutral-300 px-2 py-1 text-xs"
                        >
                          <option value="">{t('cashier.pickProduct')}</option>
                          {categories.map((category) => (
                            <optgroup key={category.id} label={category.nameAr || category.name}>
                              {category.products
                                .filter((product) => product.isAvailable && !product.is86)
                                .map((product) => (
                                  <option key={product.id} value={product.id}>
                                    {locale === 'ar' && product.nameAr ? product.nameAr : product.name} ·{' '}
                                    {formatMoney(product.priceMinor, currency)}
                                  </option>
                                ))}
                            </optgroup>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={!editPick.productId}
                          onClick={() => {
                            const product = categories
                              .flatMap((category) => category.products)
                              .find((entry) => entry.id === editPick.productId);
                            if (!product) return;
                            setEditAdd((current) => [
                              ...current,
                              {
                                productId: product.id,
                                name: locale === 'ar' && product.nameAr ? product.nameAr : product.name,
                                quantity: 1,
                                modifierIds: editPick.modifierIds,
                                groups: product.modifierGroups,
                              },
                            ]);
                            setEditPick({ productId: '', modifierIds: [] });
                          }}
                          className="rounded-md border border-neutral-300 px-2 py-1 text-xs"
                        >
                          {t('common.add')}
                        </button>
                      </div>
                      {(() => {
                        const product = categories
                          .flatMap((category) => category.products)
                          .find((entry) => entry.id === editPick.productId);
                        if (!product || product.modifierGroups.length === 0) return null;
                        return (
                          <div className="flex flex-col gap-1">
                            {product.modifierGroups.map((group) => (
                              <div key={group.id} className="flex flex-wrap items-center gap-2">
                                <span className="text-[11px] text-neutral-500">{group.name}</span>
                                {group.modifiers.map((modifier) => {
                                  const checked = editPick.modifierIds.includes(modifier.id);
                                  return (
                                    <label key={modifier.id} className="flex items-center gap-1 text-[11px]">
                                      <input
                                        type={group.maxSelect === 1 ? 'radio' : 'checkbox'}
                                        name={`add-${group.id}`}
                                        checked={checked}
                                        onChange={() =>
                                          setEditPick((current) => ({
                                            ...current,
                                            modifierIds:
                                              group.maxSelect === 1
                                                ? [
                                                    ...current.modifierIds.filter(
                                                      (id) => !group.modifiers.some((entry) => entry.id === id),
                                                    ),
                                                    modifier.id,
                                                  ]
                                                : checked
                                                  ? current.modifierIds.filter((id) => id !== modifier.id)
                                                  : [...current.modifierIds, modifier.id],
                                          }))
                                        }
                                      />
                                      <span>
                                        {modifier.name}
                                        {modifier.priceDeltaMinor !== 0
                                          ? ` +${formatMoney(modifier.priceDeltaMinor, currency)}`
                                          : ''}
                                      </span>
                                    </label>
                                  );
                                })}
                              </div>
                            ))}
                          </div>
                        );
                      })()}
                      {editAdd.map((line, index) => (
                        <div key={`${line.productId}-${index}`} className="flex items-center justify-between gap-2 text-xs">
                          <span>
                            {line.quantity}× {line.name}
                          </span>
                          <span className="flex items-center gap-1">
                            <button
                              type="button"
                              aria-label="-"
                              onClick={() =>
                                setEditAdd((current) =>
                                  current.map((entry, position) =>
                                    position === index ? { ...entry, quantity: Math.max(0, entry.quantity - 1) } : entry,
                                  ),
                                )
                              }
                              className="h-6 w-6 rounded border border-neutral-300"
                            >
                              −
                            </button>
                            <button
                              type="button"
                              aria-label="+"
                              onClick={() =>
                                setEditAdd((current) =>
                                  current.map((entry, position) =>
                                    position === index ? { ...entry, quantity: Math.min(50, entry.quantity + 1) } : entry,
                                  ),
                                )
                              }
                              className="h-6 w-6 rounded border border-neutral-300"
                            >
                              +
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditAdd((current) => current.filter((_, position) => position !== index))}
                              className="px-1 text-red-500"
                            >
                              ×
                            </button>
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-end gap-2 rounded-lg bg-amber-50 p-2">
                      <label className="flex flex-col gap-0.5 text-[10px] text-neutral-600">
                        {t('cashier.editManagerPin')}
                        <input
                          className="w-20 rounded-md border border-neutral-300 px-2 py-1 text-sm"
                          inputMode="numeric"
                          value={editPin}
                          onChange={(event) => setEditPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
                        />
                      </label>
                      <label className="flex flex-col gap-0.5 text-[10px] text-neutral-600">
                        {t('cashier.editRefundReason')}
                        <input
                          className="w-44 rounded-md border border-neutral-300 px-2 py-1 text-sm"
                          value={editReason}
                          onChange={(event) => setEditReason(event.target.value.slice(0, 280))}
                        />
                      </label>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void saveEdit()}
                        disabled={savingEdit}
                        className="rounded bg-neutral-900 px-3 py-1.5 text-sm text-white disabled:opacity-50"
                      >
                        {t('cashier.saveEdit')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditing(false);
                          setEditQty({});
                          setEditAdd([]);
                          setEditPick({ productId: '', modifierIds: [] });
                        }}
                        className="text-sm underline"
                      >
                        {t('common.cancel')}
                      </button>
                    </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        const quantities: Record<string, number> = {};
                        for (const item of openOrder.items) quantities[item.id] = item.quantity;
                        setEditQty(quantities);
                        setEditing(true);
                      }}
                      className="self-start rounded border border-neutral-300 px-3 py-1.5 text-sm"
                    >
                      {t('cashier.editItems')}
                    </button>
                  )
                ) : (
                  <p className="text-xs text-neutral-500">{t('cashier.editLocked')}</p>
                )}
              </>
            )}
          </aside>
        </section>
      ) : null}

      {tab === 'ONLINE' ? (
        <OnlineOrders orders={onlineOrders} currency={currency} />
      ) : tab === 'TILL' ? (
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

              <div className="flex flex-col gap-1 text-xs">
                <span className="text-neutral-500">{t('cashier.discountCode')}</span>
                <div className="flex items-center gap-2">
                  <input
                    className="flex-1 rounded-md border border-neutral-300 px-2 py-2 text-sm uppercase"
                    value={code}
                    onChange={(event) => {
                      setCode(event.target.value.toUpperCase());
                      // Typing over a checked code clears it: the total follows the
                      // code on the screen, never the one that was there before.
                      setCodePreview(null);
                      setCodeError(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== 'Enter') return;
                      event.preventDefault();
                      void applyCode();
                    }}
                    placeholder={canDiscount ? t('cashier.discountHint') : t('cashier.discountLocked')}
                    disabled={!canDiscount || codeBusy}
                  />
                  {codePreview ? (
                    <button
                      type="button"
                      onClick={() => {
                        setCodePreview(null);
                        setCode('');
                        setCodeError(null);
                      }}
                      className="rounded-md border border-neutral-300 px-2 py-2 text-xs"
                    >
                      {t('cashier.codeRemove')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!canDiscount || codeBusy || !code.trim()}
                      onClick={() => void applyCode()}
                      className="rounded-md bg-neutral-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-40"
                    >
                      {t('cashier.codeApply')}
                    </button>
                  )}
                </div>
                {codePreview ? (
                  <p className="text-emerald-700">
                    {t('cashier.codeOff', {
                      code: codePreview.code,
                      amount: formatMoney(codePreview.appliesMinor, currency),
                    })}
                  </p>
                ) : null}
                {codeError ? <p className="text-red-600">{codeError}</p> : null}
              </div>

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

              {previewPointsMinor > 0 ? (
                <p className="text-xs text-emerald-700">
                  {t('cashier.pointsOff', { amount: formatMoney(previewPointsMinor, currency) })}
                </p>
              ) : null}
              <p className="text-sm font-medium text-neutral-800 dark:text-neutral-100">
                {t('cashier.due')} <bdi>{formatMoney(duePreviewMinor, currency)}</bdi>
              </p>
            </div>
          }
        />
      ) : null}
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
