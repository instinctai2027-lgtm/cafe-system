'use client';

import { createRequestKeys } from '@/lib/request-key';
import { useState } from 'react';
import Link from 'next/link';
import { OrderComposer, type ComposerCategory } from '@/components/order-composer';
import { apiFetch } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';
import { errorMessage } from '@/lib/ui/error-message';
import { CustomerBar, type CustomerSummary } from '../customer-bar';

/**
 * A cashier order, taken at the counter.
 *
 * This is the one channel where the customer is standing in front of the staff,
 * so it is the one channel where the link is mandatory: the server refuses a POS
 * order with no customer, and this screen will not send one. Everything else about
 * the order - pricing, stock, the kitchen - goes through the same service the
 * waiter's tablet uses.
 */
export function PosNewOrder({
  branchId,
  currency,
  taxRateBp,
  serviceChargeBp,
  categories,
}: {
  branchId: string;
  currency: string;
  taxRateBp: number;
  serviceChargeBp: number;
  categories: ComposerCategory[];
}) {
  const { t } = useI18n();
  const [keys] = useState(createRequestKeys);
  const [customer, setCustomer] = useState<CustomerSummary | null>(null);
  const [placed, setPlaced] = useState<{ orderNumber: number; totalMinor: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{t('cashier.newOrder')}</h1>
        <Link href={`/cashier?branch=${branchId}`} className="text-sm text-neutral-500 underline">
          {t('cashier.backToTill')}
        </Link>
      </div>

      <CustomerBar value={customer} onChange={setCustomer} />
      {error ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
      {placed ? (
        <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          {t('cashier.orderPlaced', { number: placed.orderNumber })}
        </p>
      ) : null}

      <OrderComposer
        categories={categories}
        currency={currency}
        taxRateBp={taxRateBp}
        serviceChargeBp={serviceChargeBp}
        serviceTypes={['TAKEAWAY']}
        showImages={false}
        submitLabel={t('cashier.placeOrder')}
        onSubmit={async (payload) => {
          if (!customer) {
            const message = t('customer.required');
            setError(message);
            throw new Error(message);
          }
          setError(null);
          const signature = JSON.stringify([customer.id, payload]);
          try {
            const data = await apiFetch<{ order: { id: string; orderNumber: number; totalMinor: number } }>(
              '/api/orders',
              {
                method: 'POST',
                headers: { 'idempotency-key': keys.keyFor(signature) },
                body: JSON.stringify({
                  ...payload,
                  branchId,
                  source: 'POS',
                  status: 'SUBMITTED',
                  customerId: customer.id,
                }),
              },
            );
            keys.done(signature);
            setPlaced({ orderNumber: data.order.orderNumber, totalMinor: data.order.totalMinor });
            return { status: 'sent' as const, message: t('cashier.orderPlaced', { number: data.order.orderNumber }) };
          } catch (caught) {
            const message = errorMessage(caught, t, 'cashier.placeFailed');
            setError(message);
            throw new Error(message);
          }
        }}
      />

      {/* The reason the order cannot go sits where the button that refuses it is,
          not at the top of the screen: the cashier reads it under their thumb. */}
      {!customer ? (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{t('customer.required')}</p>
      ) : null}
    </div>
  );
}
