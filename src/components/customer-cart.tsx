'use client';

import { randomId } from '@/lib/request-key';
import { useMemo, useState } from 'react';

import { apiFetch } from '@/lib/ui/api';
import { errorMessage } from '@/lib/ui/error-message';
import { useI18n } from '@/lib/i18n/client';
import { formatMoney } from '@/lib/ui/format';
import { OrderBarcode } from '@/components/order-barcode';

export interface CartProduct {
  readonly id: string;
  readonly name: string;
  readonly priceMinor: number;
}

/**
 * The customer's cart on the branch page.
 *
 * It shows what the menu already shows and sends only product ids and
 * quantities. The line here is a subtotal, not the total: the branch's tax and
 * service charge are applied by the server, so the exact total is the one the
 * confirmation shows. Sending a subtotal as the expected total would make every
 * order on a branch with a service charge fail its own price check.
 */
export function CustomerCart({
  branchId,
  products,
  currency,
}: {
  branchId: string;
  products: CartProduct[];
  currency: string;
}) {
  const { t } = useI18n();
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [placed, setPlaced] = useState<{ orderNumber: number; totalMinor: number } | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => randomId());

  const lines = useMemo(
    () =>
      products
        .filter((product) => (quantities[product.id] ?? 0) > 0)
        .map((product) => ({ ...product, quantity: quantities[product.id] ?? 0 })),
    [products, quantities],
  );

  const totalMinor = lines.reduce((sum, line) => sum + line.priceMinor * line.quantity, 0);

  function add(productId: string, delta: number) {
    setQuantities((current) => {
      const next = Math.max(0, (current[productId] ?? 0) + delta);
      return { ...current, [productId]: next };
    });
  }

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const result = await apiFetch<{
        order: { orderNumber: number; totalMinor: number };
      }>('/api/customer/orders', {
        method: 'POST',
        headers: { 'idempotency-key': idempotencyKey },
        body: JSON.stringify({
          branchId,
          serviceType: 'TAKEAWAY',
          paymentMethod: 'CASH',
          items: lines.map((line) => ({ productId: line.id, quantity: line.quantity })),
        }),
      });
      setPlaced({ orderNumber: result.order.orderNumber, totalMinor: result.order.totalMinor });
      setQuantities({});
      setIdempotencyKey(randomId());
    } catch (caught) {
      // The server answers in codes; the customer reads a sentence in their own
      // language, never the English text the API happens to carry.
      setError(errorMessage(caught, t, 'error.unknown', { INSUFFICIENT_STOCK: 'c.outOfStock' }));
    } finally {
      setBusy(false);
    }
  }

  if (placed) {
    return (
      <section className="flex flex-col gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-center">
        <p className="text-sm text-emerald-800">{t('c.orderPlaced')}</p>
        <p className="text-3xl font-semibold tracking-wide">#{placed.orderNumber}</p>
        <OrderBarcode value={String(placed.orderNumber)} />
        <p className="text-sm text-emerald-800">
          {formatMoney(placed.totalMinor, currency)} · {t('c.payAtCounter')}
        </p>
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold text-neutral-600">{t('c.cartTitle')}</h2>
      <ul className="flex flex-col divide-y divide-neutral-100 rounded-2xl border border-neutral-200 bg-white">
        {products.map((product) => (
          <li key={product.id} className="flex items-center justify-between gap-2 px-3 py-2">
            <div className="flex flex-col">
              <span className="text-sm font-medium">{product.name}</span>
              <span className="text-xs text-neutral-500">{formatMoney(product.priceMinor, currency)}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => add(product.id, -1)}
                className="h-8 w-8 rounded-lg border border-neutral-300 text-sm"
                aria-label={t('c.remove')}
              >
                −
              </button>
              <span className="w-6 text-center text-sm font-medium">{quantities[product.id] ?? 0}</span>
              <button
                type="button"
                onClick={() => add(product.id, 1)}
                className="h-8 w-8 rounded-lg border border-neutral-300 text-sm"
                aria-label={t('c.add')}
              >
                +
              </button>
            </div>
          </li>
        ))}
      </ul>

      {lines.length > 0 ? (
        <div className="flex flex-col gap-2 rounded-2xl border border-neutral-200 bg-white p-4">
          <div className="flex items-center justify-between text-sm">
            <span className="text-neutral-500">{t('c.subtotal')}</span>
            <span className="text-lg font-semibold">{formatMoney(totalMinor, currency)}</span>
          </div>
          <button
            type="button"
            onClick={submit}
            disabled={busy}
            className="rounded-xl bg-neutral-900 px-4 py-3 text-sm font-medium text-white disabled:opacity-50"
          >
            {busy ? t('common.loading') : t('c.placeOrder')}
          </button>
        </div>
      ) : null}

      {error ? <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    </section>
  );
}
