'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';

import { randomId } from '@/lib/request-key';
import { apiFetch } from '@/lib/ui/api';
import { errorMessage } from '@/lib/ui/error-message';
import { useI18n } from '@/lib/i18n/client';
import { formatMoney } from '@/lib/ui/format';
import { OrderBarcode } from '@/components/order-barcode';

export interface ShopModifier {
  readonly id: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly priceDeltaMinor: number;
  readonly isDefault: boolean;
}

export interface ShopModifierGroup {
  readonly id: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly isRequired: boolean;
  readonly minSelect: number;
  readonly maxSelect: number;
  readonly modifiers: readonly ShopModifier[];
}

export interface ShopProduct {
  readonly id: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly priceMinor: number;
  readonly isAvailable: boolean;
  readonly modifierGroups: readonly ShopModifierGroup[];
}

export interface ShopSection {
  readonly id: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly products: readonly ShopProduct[];
}

type Method = 'CASH' | 'WALLET' | 'CARD';

interface CartLine {
  readonly key: string;
  readonly product: ShopProduct;
  readonly modifierIds: readonly string[];
  readonly quantity: number;
  /** Base price plus the choices on this line, before quantity. */
  readonly unitMinor: number;
}

interface PlacedOrder {
  orderNumber: number;
  totalMinor: number;
  dueMinor: number;
  discountMinor: number;
  pointsUsed: number;
  settled: boolean;
}

/**
 * The menu and the checkout on the customer's own page.
 *
 * An item that carries choices opens the same kind of sheet the till shows: each
 * choice with its price, what the branch insists on (required, how many), and the
 * running total on the add button. Two taps of the same item with the same
 * choices are one line, exactly as at the counter.
 *
 * The prices here are the menu's; the server prices the order again from the same
 * menu, and its total is the one that counts.
 */
export function CustomerShop({
  branchId,
  currency,
  sections,
  walletBalanceMinor,
  points,
}: {
  branchId: string;
  currency: string;
  sections: readonly ShopSection[];
  walletBalanceMinor: number;
  points: number;
}) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const [lines, setLines] = useState<CartLine[]>([]);
  const [sheetProduct, setSheetProduct] = useState<ShopProduct | null>(null);
  const [sheetChoice, setSheetChoice] = useState<Record<string, string[]>>({});
  const [method, setMethod] = useState<Method>('CASH');
  const [usePoints, setUsePoints] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [placed, setPlaced] = useState<PlacedOrder | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => randomId());

  const subtotalMinor = lines.reduce((sum, line) => sum + line.unitMinor * line.quantity, 0);

  const label = (entry: { name: string; nameAr: string | null }) =>
    locale === 'ar' && entry.nameAr ? entry.nameAr : entry.name;

  /** What one unit costs with the choices currently ticked on the sheet. */
  const sheetDelta = useMemo(() => {
    if (!sheetProduct) return 0;
    return sheetProduct.modifierGroups
      .flatMap((group) => group.modifiers.filter((modifier) => (sheetChoice[group.id] ?? []).includes(modifier.id)))
      .reduce((sum, modifier) => sum + modifier.priceDeltaMinor, 0);
  }, [sheetProduct, sheetChoice]);

  function openProduct(product: ShopProduct) {
    if (!product.isAvailable) return;
    if (product.modifierGroups.length === 0) {
      addLine(product, []);
      return;
    }
    // The branch's defaults are pre-ticked, which is what "the usual" means.
    const preselected: Record<string, string[]> = {};
    for (const group of product.modifierGroups) {
      preselected[group.id] = group.modifiers.filter((modifier) => modifier.isDefault).map((modifier) => modifier.id);
    }
    setSheetChoice(preselected);
    setSheetProduct(product);
  }

  function toggleModifier(group: ShopModifierGroup, modifierId: string) {
    setSheetChoice((current) => {
      const chosen = current[group.id] ?? [];
      const isOn = chosen.includes(modifierId);
      let next: string[];
      if (isOn) next = chosen.filter((id) => id !== modifierId);
      else if (group.maxSelect === 1) next = [modifierId];
      else next = [...chosen, modifierId].slice(0, Math.max(1, group.maxSelect));
      return { ...current, [group.id]: next };
    });
  }

  function missingGroups(product: ShopProduct): ShopModifierGroup[] {
    return product.modifierGroups.filter((group) => {
      const chosen = (sheetChoice[group.id] ?? []).length;
      const minimum = group.isRequired ? Math.max(1, group.minSelect) : group.minSelect;
      return chosen < minimum;
    });
  }

  function addLine(product: ShopProduct, modifierIds: readonly string[]) {
    const unitMinor =
      product.priceMinor +
      product.modifierGroups
        .flatMap((group) => group.modifiers)
        .filter((modifier) => modifierIds.includes(modifier.id))
        .reduce((sum, modifier) => sum + modifier.priceDeltaMinor, 0);
    const signature = `${product.id}|${[...modifierIds].sort().join(',')}`;
    setLines((current) => {
      const existing = current.findIndex(
        (line) => `${line.product.id}|${[...line.modifierIds].sort().join(',')}` === signature,
      );
      if (existing >= 0) {
        const next = [...current];
        const line = next[existing]!;
        next[existing] = { ...line, quantity: line.quantity + 1 };
        return next;
      }
      return [
        ...current,
        { key: `${product.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, product, modifierIds: [...modifierIds], quantity: 1, unitMinor },
      ];
    });
    setSheetProduct(null);
    setSheetChoice({});
  }

  function confirmSheet() {
    if (!sheetProduct) return;
    const missing = missingGroups(sheetProduct);
    if (missing.length > 0) {
      setError(t('c.chooseRequired', { group: label(missing[0]!) }));
      return;
    }
    setError(null);
    addLine(sheetProduct, Object.values(sheetChoice).flat());
  }

  function bump(key: string, delta: number) {
    setLines((current) =>
      current
        .map((line) => (line.key === key ? { ...line, quantity: Math.max(0, line.quantity + delta) } : line))
        .filter((line) => line.quantity > 0),
    );
  }

  async function placeOrder() {
    if (lines.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const result = await apiFetch<{
        order: {
          orderNumber: number;
          totalMinor: number;
          dueMinor: number;
          discountMinor: number;
          pointsUsed: number;
          settled: boolean;
        };
      }>('/api/customer/orders', {
        method: 'POST',
        headers: { 'idempotency-key': idempotencyKey },
        body: JSON.stringify({
          branchId,
          serviceType: 'TAKEAWAY',
          paymentMethod: method,
          discountCode: code.trim() ? code.trim() : null,
          pointsToRedeem: usePoints ? points : 0,
          items: lines.map((line) => ({
            productId: line.product.id,
            quantity: line.quantity,
            modifierIds: line.modifierIds,
          })),
        }),
      });
      setPlaced({
        orderNumber: result.order.orderNumber,
        totalMinor: result.order.totalMinor,
        dueMinor: result.order.dueMinor,
        discountMinor: result.order.discountMinor,
        pointsUsed: result.order.pointsUsed,
        settled: result.order.settled,
      });
      setLines([]);
      setCode('');
      setUsePoints(false);
      setIdempotencyKey(randomId());
      router.refresh();
    } catch (caught) {
      setError(
        errorMessage(caught, t, 'error.unknown', {
          INSUFFICIENT_STOCK: 'c.outOfStock',
          INSUFFICIENT_BALANCE: 'c.walletShort',
          MODIFIER_INVALID: 'c.chooseRequiredShort',
        }),
      );
    } finally {
      setBusy(false);
    }
  }

  if (placed) {
    return (
      <section className="flex flex-col gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-center dark:border-emerald-800 dark:bg-emerald-950">
        <p className="text-sm text-emerald-800 dark:text-emerald-200">
          {placed.settled ? t('c.orderPaid') : t('c.orderPlaced')}
        </p>
        <p className="text-3xl font-semibold tracking-wide">#{placed.orderNumber}</p>
        <OrderBarcode value={String(placed.orderNumber)} />
        <p className="text-sm text-emerald-800 dark:text-emerald-200">
          {formatMoney(placed.totalMinor, currency)}
          {placed.discountMinor > 0 ? ` · ${t('c.saved', { amount: formatMoney(placed.discountMinor, currency) })}` : ''}
          {placed.pointsUsed > 0 ? ` · ${t('c.pointsUsed', { points: String(placed.pointsUsed) })}` : ''}
        </p>
        {placed.dueMinor > 0 ? (
          <p className="text-sm text-emerald-800 dark:text-emerald-200">
            {t('c.dueAtCounter', { amount: formatMoney(placed.dueMinor, currency) })}
          </p>
        ) : null}
        <button type="button" onClick={() => setPlaced(null)} className="mt-1 self-center text-xs underline">
          {t('c.orderAgain')}
        </button>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-4">
      {sections.map((section) => (
        <div key={section.id} className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-neutral-600 dark:text-neutral-300">{label(section)}</h2>
          <ul className="flex flex-col divide-y divide-neutral-100 rounded-2xl border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
            {section.products.map((product) => (
              <li key={product.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <button
                  type="button"
                  disabled={!product.isAvailable}
                  onClick={() => openProduct(product)}
                  className="flex min-w-0 flex-1 flex-col items-start text-start disabled:opacity-50"
                >
                  <span className="truncate text-sm font-medium">{label(product)}</span>
                  <span className="text-xs text-neutral-500 dark:text-neutral-400">
                    {formatMoney(product.priceMinor, currency)}
                    {product.modifierGroups.length > 0 ? ` · ${t('c.hasChoices')}` : ''}
                  </span>
                </button>
                {product.isAvailable ? (
                  <button
                    type="button"
                    onClick={() => openProduct(product)}
                    className="h-8 w-8 rounded-full bg-neutral-900 text-lg leading-none text-white dark:bg-white dark:text-neutral-900"
                    aria-label="+"
                  >
                    +
                  </button>
                ) : (
                  <span className="text-xs text-neutral-400">{t('c.unavailable')}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}

      {sheetProduct ? (
        <div data-modifier-sheet className="fixed inset-0 z-40 flex items-end bg-black/40 p-0 sm:items-center sm:justify-center sm:p-4">
          <div className="max-h-[85dvh] w-full overflow-auto rounded-t-2xl bg-white p-4 dark:bg-neutral-900 sm:max-w-md sm:rounded-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold">{label(sheetProduct)}</h3>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">
                  {formatMoney(sheetProduct.priceMinor, currency)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSheetProduct(null);
                  setSheetChoice({});
                  setError(null);
                }}
                className="text-sm text-neutral-500 underline"
              >
                {t('common.cancel')}
              </button>
            </div>

            <div className="mt-3 flex flex-col gap-3">
              {sheetProduct.modifierGroups.map((group) => {
                const chosen = sheetChoice[group.id] ?? [];
                const minimum = group.isRequired ? Math.max(1, group.minSelect) : group.minSelect;
                return (
                  <div key={group.id}>
                    <p className="mb-1 flex items-center justify-between text-xs font-medium text-neutral-600 dark:text-neutral-300">
                      <span>{label(group)}</span>
                      <span className="text-neutral-400">
                        {minimum > 0
                          ? t('c.chooseAtLeast', { count: String(minimum) })
                          : t('c.chooseOptional')}
                        {group.maxSelect > 1 ? ` · ${t('c.upTo', { count: String(group.maxSelect) })}` : ''}
                      </span>
                    </p>
                    <ul className="flex flex-col divide-y divide-neutral-100 rounded-xl border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
                      {group.modifiers.map((modifier) => {
                        const on = chosen.includes(modifier.id);
                        return (
                          <li key={modifier.id}>
                            <button
                              type="button"
                              data-modifier-option={modifier.id}
                              aria-pressed={on}
                              onClick={() => toggleModifier(group, modifier.id)}
                              className={`flex w-full items-center justify-between gap-3 px-3 py-2 text-sm ${
                                on ? 'bg-neutral-900 text-white dark:bg-white dark:text-neutral-900' : ''
                              }`}
                            >
                              <span>{label(modifier)}</span>
                              <span className="text-xs">
                                {modifier.priceDeltaMinor !== 0
                                  ? `${modifier.priceDeltaMinor > 0 ? '+' : '-'}${formatMoney(Math.abs(modifier.priceDeltaMinor), currency)}`
                                  : t('c.free')}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              data-add-line
              onClick={confirmSheet}
              className="mt-4 w-full rounded-xl bg-neutral-900 px-4 py-3 text-sm font-medium text-white dark:bg-white dark:text-neutral-900"
            >
              {t('c.addFor', { amount: formatMoney(sheetProduct.priceMinor + sheetDelta, currency) })}
            </button>
          </div>
        </div>
      ) : null}

      <section className="flex flex-col gap-3 rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900">
        <h2 className="text-sm font-semibold text-neutral-600 dark:text-neutral-300">{t('c.cartTitle')}</h2>
        {lines.length === 0 ? (
          <p className="text-sm text-neutral-400">{t('c.cartEmpty')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {lines.map((line) => (
              <li key={line.key} className="flex items-start justify-between gap-2 text-sm">
                <span className="min-w-0">
                  <span className="block truncate">{label(line.product)}</span>
                  {line.modifierIds.length > 0 ? (
                    <span className="block text-xs text-neutral-500 dark:text-neutral-400">
                      {line.product.modifierGroups
                        .flatMap((group) => group.modifiers)
                        .filter((modifier) => line.modifierIds.includes(modifier.id))
                        .map((modifier) => label(modifier))
                        .join(' · ')}
                    </span>
                  ) : null}
                  <span className="mt-1 flex items-center gap-2">
                    <button
                      type="button"
                      aria-label="-"
                      onClick={() => bump(line.key, -1)}
                      className="h-6 w-6 rounded-full border border-neutral-300 text-sm leading-none dark:border-neutral-700"
                    >
                      −
                    </button>
                    <span className="w-5 text-center text-xs">{line.quantity}</span>
                    <button
                      type="button"
                      aria-label="+"
                      onClick={() => bump(line.key, 1)}
                      className="h-6 w-6 rounded-full bg-neutral-900 text-sm leading-none text-white dark:bg-white dark:text-neutral-900"
                    >
                      +
                    </button>
                  </span>
                </span>
                <span className="whitespace-nowrap font-medium">
                  {formatMoney(line.unitMinor * line.quantity, currency)}
                </span>
              </li>
            ))}
          </ul>
        )}

        <div>
          <p className="mb-1.5 text-xs font-medium text-neutral-500 dark:text-neutral-400">{t('c.payWith')}</p>
          <div className="grid grid-cols-2 gap-1.5">
            {(['CASH', 'CARD', 'WALLET'] as const).map((entry) => {
              const disabled = entry === 'WALLET' && walletBalanceMinor < subtotalMinor;
              return (
                <button
                  key={entry}
                  type="button"
                  disabled={disabled}
                  onClick={() => setMethod(entry)}
                  className={`rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-40 ${
                    method === entry
                      ? 'border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900'
                      : 'border-neutral-300 dark:border-neutral-700'
                  }`}
                >
                  {t(`c.pay.${entry}` as Parameters<typeof t>[0])}
                </button>
              );
            })}
          </div>
          {method === 'CARD' ? (
            <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">{t('c.cardPlaceholder')}</p>
          ) : null}
          {method === 'WALLET' ? (
            <p className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">
              {t('c.walletBalance', { amount: formatMoney(walletBalanceMinor, currency) })}
            </p>
          ) : null}
        </div>

        <label className="flex flex-col gap-1 text-xs">
          <span className="text-neutral-500 dark:text-neutral-400">{t('c.discountCode')}</span>
          <input
            value={code}
            onChange={(event) => setCode(event.target.value.toUpperCase().slice(0, 40))}
            placeholder={t('c.discountHint')}
            className="rounded-lg border border-neutral-300 px-3 py-2 text-sm dark:border-neutral-700 dark:bg-neutral-950"
          />
        </label>

        {points > 0 ? (
          <label className="flex items-center justify-between gap-2 text-sm">
            <span>{t('c.usePoints', { points: String(points) })}</span>
            <input
              type="checkbox"
              checked={usePoints}
              onChange={(event) => setUsePoints(event.target.checked)}
              className="h-4 w-4"
            />
          </label>
        ) : null}

        <div className="flex items-center justify-between border-t border-neutral-100 pt-2 text-sm dark:border-neutral-800">
          <span className="text-neutral-500 dark:text-neutral-400">{t('c.menuSubtotal')}</span>
          <span className="font-semibold">{formatMoney(subtotalMinor, currency)}</span>
        </div>
        <p className="text-[11px] text-neutral-400">{t('c.totalAtConfirm')}</p>

        <button
          type="button"
          data-confirm-order
          disabled={busy || lines.length === 0}
          onClick={() => void placeOrder()}
          className="rounded-xl bg-neutral-900 px-4 py-3 text-sm font-medium text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900"
        >
          {busy ? t('common.loading') : t('c.confirmOrder')}
        </button>
        {error ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
      </section>
    </section>
  );
}
