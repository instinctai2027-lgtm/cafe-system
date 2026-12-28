'use client';

import Image from 'next/image';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { applyBasisPoints } from '@/lib/money';
import { formatMoney } from '@/lib/ui/format';
import { apiFetch } from '@/lib/ui/api';
import { errorMessage } from '@/lib/ui/error-message';

import { useI18n } from '@/lib/i18n/client';

/**
 * The order composer shared by the waiter tablet and the customer-facing QR /
 * kiosk screens.
 *
 * The prices it shows are for the person tapping: the server recalculates every
 * line from the database before the order exists, and the total the composer
 * believes is sent along only so the server can tell the tablet its menu is out
 * of date instead of silently charging a different amount.
 */

export interface ComposerModifier {
  id: string;
  name: string;
  priceDeltaMinor: number;
  isDefault: boolean;
}

export interface ComposerGroup {
  id: string;
  name: string;
  isRequired: boolean;
  minSelect: number;
  maxSelect: number;
  modifiers: ComposerModifier[];
}

export interface ComposerProduct {
  id: string;
  name: string;
  nameAr: string | null;
  priceMinor: number;
  isAvailable: boolean;
  is86: boolean;
  station: string;
  imageUrl?: string | null;
  modifierGroups: ComposerGroup[];
}

export interface ComposerCategory {
  id: string;
  name: string;
  nameAr?: string | null;
  products: ComposerProduct[];
}

export interface ComposerTable {
  id: string;
  tableNumber: string;
  floor: string;
  zone: string | null;
  status: string;
}

type FailureKey =
  | 'composer.failedPriceChanged'
  | 'composer.failedProductUnavailable'
  | 'composer.failedStock'
  | 'composer.failedModifier';

/** Server codes that mean the order cannot go as it stands. */
const FAILURE_KEYS: Record<string, FailureKey> = {
  PRICE_CHANGED: 'composer.failedPriceChanged',
  PRODUCT_UNAVAILABLE: 'composer.failedProductUnavailable',
  INSUFFICIENT_STOCK: 'composer.failedStock',
  MODIFIER_INVALID: 'composer.failedModifier',
};

interface CartLine {
  key: string;
  /** Product plus the exact set of choices: two lines with the same signature are one line. */
  signature: string;
  product: ComposerProduct;
  quantity: number;
  modifierIds: string[];
  notes: string;
  unitPriceMinor: number;
  modifiersTotalMinor: number;
}

export interface SubmitPayload {
  serviceType: 'DINE_IN' | 'TAKEAWAY';
  tableId: string | null;
  items: { productId: string; quantity: number; modifierIds: string[]; notes: string | null }[];
  notes: string | null;
  expectedTotalMinor: number;
}

export interface SubmitResult {
  status: 'sent' | 'queued';
  message: string;
}

interface ComposerProps {
  categories: ComposerCategory[];
  currency: string;
  /**
   * The branch's rates. The screen shows what the customer actually pays, which
   * is subtotal plus service charge plus tax - the same arithmetic the server
   * does - and sends that total along as `expectedTotalMinor`. Leaving them out
   * is only correct for a branch that charges neither.
   */
  taxRateBp?: number;
  serviceChargeBp?: number;
  tables?: ComposerTable[];
  /**
   * Product photos on the cards. The waiter's tablet turns them off: a floor
   * screen is read at a glance and a photo of a coffee adds nothing a waiter
   * does not already know, while the customer's QR and kiosk screens keep them.
   */
  showImages?: boolean;
  showTablePicker?: boolean;
  serviceTypes?: ('DINE_IN' | 'TAKEAWAY')[];
  submitLabel: string;
  onSubmit: (payload: SubmitPayload) => Promise<SubmitResult>;
  /** Staff screens pass their branch so the composer can offer a repeat; customer screens do not. */
  repeatBranchId?: string;
  /**
   * What the till puts above the cart: the customer, the payment method, the
   * discount and the points. The composer owns the cart, so a screen that needs
   * those to sit next to it passes them in rather than rebuilding the cart.
   */
  panelTop?: ReactNode;
  /**
   * A till shows every product on one screen under its section headings, because
   * a cashier serving a queue should not have to hunt through tabs. The waiter's
   * tablet keeps the tabs: a floor screen is read at a glance.
   */
  showAllTab?: boolean;
  /** Fires whenever the cart changes, so the panel can price what it is paying for. */
  onDraftChange?: (draft: {
    lineCount: number;
    totalMinor: number;
    subtotalMinor: number;
    serviceChargeMinor: number;
    taxMinor: number;
    items: { name: string; quantity: number; unitMinor: number; lineTotalMinor: number }[];
  }) => void;
}

export function OrderComposer({
  categories,
  currency,
  taxRateBp = 0,
  serviceChargeBp = 0,
  tables = [],
  showImages = true,
  showTablePicker = false,
  serviceTypes = ['DINE_IN'],
  submitLabel,
  onSubmit,
  repeatBranchId,
  panelTop,
  onDraftChange,
  showAllTab = false,
}: ComposerProps) {
  const { t, locale } = useI18n();
  const ALL = '__all__';
  const [activeCategory, setActiveCategory] = useState(showAllTab ? ALL : (categories[0]?.id ?? ''));
  const [tableId, setTableId] = useState<string | null>(tables[0]?.id ?? null);
  const [serviceType, setServiceType] = useState<'DINE_IN' | 'TAKEAWAY'>(serviceTypes[0] ?? 'DINE_IN');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [orderNotes, setOrderNotes] = useState('');
  const [sheetProduct, setSheetProduct] = useState<ComposerProduct | null>(null);
  const [banner, setBanner] = useState<{ tone: 'ok' | 'warn' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const activeCategoryEntry = useMemo(
    () => categories.find((category) => category.id === activeCategory) ?? categories[0] ?? null,
    [categories, activeCategory],
  );
  const products = useMemo(() => activeCategoryEntry?.products ?? [], [activeCategoryEntry]);

  const subtotalMinor = cart.reduce(
    (sum, line) => sum + line.unitPriceMinor * line.quantity + line.modifiersTotalMinor * line.quantity,
    0,
  );
  // Same helpers the server prices with, so the number on this screen and the
  // number on the bill cannot drift apart.
  const serviceChargeMinor = applyBasisPoints(subtotalMinor, serviceChargeBp);
  const taxMinor = applyBasisPoints(subtotalMinor, taxRateBp);
  const totalMinor = subtotalMinor + serviceChargeMinor + taxMinor;

  useEffect(() => {
    onDraftChange?.({
      lineCount: cart.length,
      totalMinor,
      subtotalMinor,
      serviceChargeMinor,
      taxMinor,
      items: cart.map((line) => ({
        name: line.product.name,
        quantity: line.quantity,
        unitMinor: line.unitPriceMinor + line.modifiersTotalMinor,
        lineTotalMinor: (line.unitPriceMinor + line.modifiersTotalMinor) * line.quantity,
      })),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart, totalMinor]);

  function addToCart(product: ComposerProduct, modifierIds: string[], quantity = 1) {
    const selected = product.modifierGroups
      .flatMap((group) => group.modifiers)
      .filter((modifier) => modifierIds.includes(modifier.id));
    const modifiersTotalMinor = selected.reduce((sum, modifier) => sum + modifier.priceDeltaMinor, 0);
    const signature = `${product.id}|${[...modifierIds].sort().join(',')}`;

    setCart((current) => {
      // The same item with the same choices is the same line: the second tap
      // raises the quantity instead of stacking a twin under it. Different
      // choices, or a line carrying a note, stay separate.
      const existing = current.findIndex((line) => line.signature === signature && line.notes.trim() === '');
      if (existing >= 0) {
        const next = [...current];
        const line = next[existing]!;
        next[existing] = { ...line, quantity: line.quantity + quantity };
        return next;
      }
      return [
        ...current,
        {
          key: `${product.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          signature,
          product,
          quantity,
          modifierIds,
          notes: '',
          unitPriceMinor: product.priceMinor,
          modifiersTotalMinor,
        },
      ];
    });
    setSheetProduct(null);
  }

  async function repeatLastOrder() {
    setBusy(true);
    setBanner(null);
    try {
      const data = await apiFetch<{ last: { orderNumber: number; lines: { productId: string; quantity: number; modifierIds: string[]; notes: string | null }[] } | null }>(
        `/api/orders/last?branchId=${repeatBranchId}`,
      );
      if (!data.last) {
        setBanner({ tone: 'warn', text: t('composer.noLastOrder') });
        return;
      }
      const byId = new Map(
        categories.flatMap((category) => category.products).map((product) => [product.id, product] as const),
      );
      let added = 0;
      let skipped = 0;
      const lines: CartLine[] = [];
      for (const line of data.last.lines) {
        const product = byId.get(line.productId);
        if (!product || !product.isAvailable || product.is86) {
          skipped += 1;
          continue;
        }
        const selectedModifiers = product.modifierGroups
          .flatMap((group) => group.modifiers)
          .filter((modifier) => line.modifierIds.includes(modifier.id));
        const modifiersTotalMinor = selectedModifiers.reduce((sum, modifier) => sum + modifier.priceDeltaMinor, 0);
        const keptIds = line.modifierIds.filter((id: string) =>
          selectedModifiers.some((modifier) => modifier.id === id),
        );
        lines.push({
          key: `${product.id}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          signature: `${product.id}|${[...keptIds].sort().join(',')}`,
          product,
          quantity: line.quantity,
          modifierIds: keptIds,
          notes: line.notes ?? '',
          unitPriceMinor: product.priceMinor,
          modifiersTotalMinor,
        });
        added += 1;
      }
      if (lines.length > 0) setCart((current) => [...current, ...lines]);
      setBanner({
        tone: skipped > 0 ? 'warn' : 'ok',
        text: t('composer.repeatResult', { order: data.last.orderNumber, added, skipped }),
      });
    } catch (caught) {
      setBanner({ tone: 'error', text: errorMessage(caught, t, 'composer.repeatFailed') });
    } finally {
      setBusy(false);
    }
  }

  function changeQuantity(key: string, delta: number) {
    setCart((current) =>
      current
        .map((line) => (line.key === key ? { ...line, quantity: Math.max(0, line.quantity + delta) } : line))
        .filter((line) => line.quantity > 0),
    );
  }

  async function handleSubmit() {
    if (cart.length === 0) return;
    setBusy(true);
    setBanner(null);
    try {
      const result = await onSubmit({
        serviceType,
        tableId: serviceType === 'DINE_IN' ? tableId : null,
        items: cart.map((line) => ({
          productId: line.product.id,
          quantity: line.quantity,
          modifierIds: line.modifierIds,
          notes: line.notes.trim() ? line.notes.trim() : null,
        })),
        notes: orderNotes.trim() ? orderNotes.trim() : null,
        expectedTotalMinor: totalMinor,
      });
      setCart([]);
      setOrderNotes('');
      setBanner({
        tone: result.status === 'queued' ? 'warn' : 'ok',
        text: result.message,
      });
    } catch (error) {
      // A refused order has to say why, in the waiter's own words. These are the
      // codes the outbox holds for review: each one means a person has to change
      // something before the order can reach the kitchen.
      const code = (error as { code?: string } | null)?.code;
      const key = code ? FAILURE_KEYS[code] : undefined;
      setBanner({
        tone: 'error',
        text: key ? t(key) : errorMessage(error, t, 'waiter.sendFailed'),
      });
    } finally {
      setBusy(false);
    }
  }

  /**
   * One product card. The till shows them under their section headings, so the
   * card takes the section it belongs to rather than reading the active tab.
   */
  function renderProduct(product: ComposerProduct, category: ComposerCategory | null) {
    const categoryLabel = category ? (locale === 'ar' && category.nameAr ? category.nameAr : category.name) : '';
    return (
      <button
        key={product.id}
        type="button"
        disabled={!product.isAvailable}
        onClick={() => {
          if (product.modifierGroups.length > 0) setSheetProduct(product);
          else addToCart(product, []);
        }}
        className={`flex min-h-24 flex-col justify-between gap-2 rounded-xl border p-3 text-start transition ${
          product.isAvailable
            ? 'border-neutral-200 bg-white hover:border-neutral-900'
            : 'border-neutral-200 bg-neutral-100 opacity-60'
        }`}
      >
        {showImages && product.imageUrl ? (
          <Image
            src={product.imageUrl}
            alt=""
            width={320}
            height={180}
            sizes="(max-width: 640px) 45vw, 180px"
            className="h-16 w-full rounded-lg object-cover"
          />
        ) : null}
        <span className="flex flex-col gap-0.5">
          {!showImages && !showAllTab ? (
            <span className="text-[11px] uppercase tracking-wide text-neutral-400">{categoryLabel}</span>
          ) : null}
          <span className={showImages ? 'text-sm font-medium leading-tight' : 'text-[15px] font-semibold leading-tight'}>
            {locale === 'ar' && product.nameAr ? product.nameAr : product.name}
            {product.nameAr ? (
              <span className="block text-xs font-normal text-neutral-500">
                {locale === 'ar' ? product.name : product.nameAr}
              </span>
            ) : null}
          </span>
        </span>
        <span className="mt-2 flex items-center gap-2 text-sm">
          {product.is86 ? <span className="text-xs text-red-600">{t('composer.86')}</span> : null}
          {!product.isAvailable && !product.is86 ? (
            <span className="text-xs text-neutral-500">{t('composer.off')}</span>
          ) : null}
          <bdi className="ms-auto font-semibold tabular-nums">{formatMoney(product.priceMinor, currency)}</bdi>
        </span>
      </button>
    );
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
      <section className="flex flex-col gap-4">
        {showTablePicker ? (
          <div className="rounded-xl border border-neutral-200 bg-white p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{t('composer.table')}</span>
              <div className="flex flex-wrap gap-1.5">
                {tables.map((table) => (
                  <button
                    key={table.id}
                    type="button"
                    onClick={() => {
                      setTableId(table.id);
                      setServiceType('DINE_IN');
                    }}
                    className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${
                      tableId === table.id
                        ? 'border-neutral-900 bg-neutral-900 text-white'
                        : 'border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50'
                    }`}
                  >
                    {table.tableNumber}
                    <span className="ms-1 text-[11px] opacity-70">{table.zone ?? table.floor}</span>
                  </button>
                ))}
              </div>
              {serviceTypes.includes('TAKEAWAY') ? (
                <button
                  type="button"
                  onClick={() => {
                    setTableId(null);
                    setServiceType('TAKEAWAY');
                  }}
                  className={`ms-auto rounded-lg border px-3 py-1.5 text-sm font-medium ${
                    serviceType === 'TAKEAWAY'
                      ? 'border-neutral-900 bg-neutral-900 text-white'
                      : 'border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50'
                  }`}
                >
                  {t('common.takeaway')}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="flex flex-wrap gap-1.5">
          {showAllTab ? (
            <button
              type="button"
              onClick={() => setActiveCategory(ALL)}
              className={`rounded-full px-3.5 py-1.5 text-sm font-medium ${
                activeCategory === ALL
                  ? 'bg-neutral-900 text-white'
                  : 'bg-white text-neutral-600 ring-1 ring-neutral-200 hover:bg-neutral-50'
              }`}
            >
              {t('composer.all')}
            </button>
          ) : null}
          {categories.map((category) => (
            <button
              key={category.id}
              type="button"
              onClick={() => setActiveCategory(category.id)}
              className={`rounded-full px-3.5 py-1.5 text-sm font-medium ${
                activeCategory === category.id
                  ? 'bg-neutral-900 text-white'
                  : 'bg-white text-neutral-600 ring-1 ring-neutral-200 hover:bg-neutral-50'
              }`}
            >
              {locale === 'ar' && category.nameAr ? category.nameAr : category.name}
            </button>
          ))}
        </div>

        {showAllTab && activeCategory === ALL ? (
          <div className="flex flex-col gap-5">
            {categories.map((category) => (
              <section key={category.id}>
                <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-neutral-500">
                  {locale === 'ar' && category.nameAr ? category.nameAr : category.name}
                </h3>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
                  {category.products.map((product) => renderProduct(product, category))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
            {products.map((product) => renderProduct(product, activeCategoryEntry))}
          </div>
        )}
      </section>

      <aside className="flex flex-col gap-3 rounded-xl border border-neutral-200 bg-white p-4">
        {panelTop}
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-neutral-500">{t('common.order')}</h2>
          <div className="flex items-center gap-4 whitespace-nowrap">
            {repeatBranchId ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void repeatLastOrder()}
                className="text-xs text-neutral-500 underline disabled:opacity-50"
              >
                {t('composer.repeat')}
              </button>
            ) : null}
            {cart.length > 0 ? (
              <button type="button" className="text-xs text-neutral-500 underline" onClick={() => setCart([])}>
                {t('common.clear')}
              </button>
            ) : null}
          </div>
        </div>

        {cart.length === 0 ? (
          <p className="py-6 text-sm text-neutral-400">{t('composer.empty')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {cart.map((line) => (
              <li key={line.key} className="rounded-lg bg-neutral-50 p-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium">{line.product.name}</p>
                    {line.modifierIds.length > 0 ? (
                      <p className="text-xs text-neutral-500">
                        {line.product.modifierGroups
                          .flatMap((group) => group.modifiers)
                          .filter((modifier) => line.modifierIds.includes(modifier.id))
                          .map((modifier) => modifier.name)
                          .join(' · ')}
                      </p>
                    ) : null}
                    <input
                      value={line.notes}
                      onChange={(event) =>
                        setCart((current) =>
                          current.map((entry) =>
                            entry.key === line.key ? { ...entry, notes: event.target.value } : entry,
                          ),
                        )
                      }
                      placeholder={t('composer.itemNote')}
                      className="mt-1 w-full rounded border border-neutral-200 bg-white px-2 py-1 text-xs"
                    />
                  </div>
                  <span className="whitespace-nowrap text-sm font-medium">
                    <span className="tabular-nums">{formatMoney((line.unitPriceMinor + line.modifiersTotalMinor) * line.quantity, currency)}</span>
                  </span>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => changeQuantity(line.key, -1)}
                    className="h-7 w-7 rounded border border-neutral-300 text-sm"
                  >
                    −
                  </button>
                  <span className="w-6 text-center text-sm">{line.quantity}</span>
                  <button
                    type="button"
                    onClick={() => changeQuantity(line.key, 1)}
                    className="h-7 w-7 rounded border border-neutral-300 text-sm"
                  >
                    +
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        <textarea
          value={orderNotes}
          onChange={(event) => setOrderNotes(event.target.value)}
          placeholder={t('composer.orderNote')}
          rows={2}
          className="w-full rounded-lg border border-neutral-200 px-2.5 py-2 text-sm"
        />

        <div className="flex flex-col gap-1 border-t border-neutral-100 pt-3 text-sm tabular-nums">
          {serviceChargeMinor > 0 || taxMinor > 0 ? (
            <div className="flex items-center justify-between text-neutral-600">
              <span>{t('composer.subtotal')}</span>
              <span>{formatMoney(subtotalMinor, currency)}</span>
            </div>
          ) : null}
          {serviceChargeMinor > 0 ? (
            <div className="flex items-center justify-between text-neutral-600">
              <span>{t('composer.serviceCharge')}</span>
              <span>{formatMoney(serviceChargeMinor, currency)}</span>
            </div>
          ) : null}
          {taxMinor > 0 ? (
            <div className="flex items-center justify-between text-neutral-600">
              <span>{t('composer.tax')}</span>
              <span>{formatMoney(taxMinor, currency)}</span>
            </div>
          ) : null}
          <div className="flex items-center justify-between text-lg font-semibold">
            <span>{t('common.total')}</span>
            <span className="tabular-nums">{formatMoney(totalMinor, currency)}</span>
          </div>
        </div>

        {banner ? (
          <p
            className={`rounded-lg px-3 py-2 text-sm ${
              banner.tone === 'ok'
                ? 'bg-emerald-50 text-emerald-800'
                : banner.tone === 'warn'
                  ? 'bg-amber-50 text-amber-800'
                  : 'bg-red-50 text-red-700'
            }`}
          >
            {banner.text}
          </p>
        ) : null}

        <button
          type="button"
          disabled={busy || cart.length === 0 || (serviceType === 'DINE_IN' && showTablePicker && !tableId)}
          onClick={handleSubmit}
          className="min-h-14 rounded-lg bg-neutral-900 px-4 text-base font-semibold text-white disabled:opacity-50"
        >
          {busy ? t('composer.sending') : submitLabel}
        </button>
      </aside>

      {sheetProduct ? (
        <ModifierSheet
          product={sheetProduct}
          currency={currency}
          onClose={() => setSheetProduct(null)}
          onAdd={addToCart}
        />
      ) : null}
    </div>
  );
}

function ModifierSheet({
  product,
  currency,
  onClose,
  onAdd,
}: {
  product: ComposerProduct;
  currency: string;
  onClose: () => void;
  onAdd: (product: ComposerProduct, modifierIds: string[]) => void;
}) {
  const { t, locale } = useI18n();
  const [selected, setSelected] = useState<string[]>(() =>
    product.modifierGroups.flatMap((group) =>
      group.modifiers.filter((modifier) => modifier.isDefault).slice(0, 1).map((modifier) => modifier.id),
    ),
  );

  function toggle(group: ComposerGroup, modifierId: string) {
    setSelected((current) => {
      const inGroup = current.filter((id) => group.modifiers.some((modifier) => modifier.id === id));
      if (inGroup.includes(modifierId)) {
        return current.filter((id) => id !== modifierId);
      }
      if (group.maxSelect === 1) {
        return [...current.filter((id) => !inGroup.includes(id)), modifierId];
      }
      if (inGroup.length >= group.maxSelect) return current;
      return [...current, modifierId];
    });
  }

  const missing = product.modifierGroups.filter((group) => {
    if (!group.isRequired) return false;
    const count = selected.filter((id) => group.modifiers.some((modifier) => modifier.id === id)).length;
    return count < Math.max(1, group.minSelect);
  });

  const delta = product.modifierGroups
    .flatMap((group) => group.modifiers)
    .filter((modifier) => selected.includes(modifier.id))
    .reduce((sum, modifier) => sum + modifier.priceDeltaMinor, 0);

  return (
    <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-6">
      <div className="flex max-h-[85dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl bg-white sm:rounded-2xl">
        <div className="flex items-start justify-between border-b border-neutral-100 p-4">
          <div>
            <h3 className="text-base font-semibold">
            {locale === 'ar' && product.nameAr ? product.nameAr : product.name}
          </h3>
            <p className="text-sm text-neutral-500">{formatMoney(product.priceMinor + delta, currency)}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 text-neutral-500">
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {product.modifierGroups.map((group) => (
            <fieldset key={group.id} className="mb-4">
              <legend className="mb-1.5 flex items-center gap-2 text-sm font-medium">
                {group.name}
                {group.isRequired ? (
                  <span className="rounded bg-neutral-900 px-1.5 py-0.5 text-[10px] uppercase text-white">{t('composer.required')}</span>
                ) : (
                  <span className="text-[11px] text-neutral-400">
                    {t('composer.upTo', { count: group.maxSelect })}
                  </span>
                )}
              </legend>
              <div className="flex flex-wrap gap-1.5">
                {group.modifiers.map((modifier) => {
                  const isSelected = selected.includes(modifier.id);
                  return (
                    <button
                      key={modifier.id}
                      type="button"
                      onClick={() => toggle(group, modifier.id)}
                      className={`rounded-lg border px-3 py-2 text-sm ${
                        isSelected
                          ? 'border-neutral-900 bg-neutral-900 text-white'
                          : 'border-neutral-300 bg-white text-neutral-700'
                      }`}
                    >
                      {modifier.name}
                      {modifier.priceDeltaMinor !== 0 ? (
                        <span className="ms-1 text-xs opacity-80">
                          +{formatMoney(modifier.priceDeltaMinor, currency)}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </div>

        <div className="border-t border-neutral-100 p-4">
          {missing.length > 0 ? (
            <p className="mb-2 text-xs text-amber-700">{t('composer.choose', { groups: missing.map((group) => group.name).join('، ') })}</p>
          ) : null}
          <button
            type="button"
            disabled={missing.length > 0}
            onClick={() => onAdd(product, selected)}
            className="w-full rounded-lg bg-neutral-900 px-4 py-3 text-base font-medium text-white disabled:opacity-50"
          >
            {t('composer.add')} · {formatMoney(product.priceMinor + delta, currency)}
          </button>
        </div>
      </div>
    </div>
  );
}
