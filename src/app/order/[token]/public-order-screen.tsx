'use client';

import { createRequestKeys } from '@/lib/request-key';
import { useState } from 'react';
import { OrderComposer, type ComposerCategory, type SubmitPayload } from '@/components/order-composer';
import { apiFetch } from '@/lib/ui/api';
import { errorMessage } from '@/lib/ui/error-message';

import { useI18n } from '@/lib/i18n/client';

interface PublicOrderScreenProps {
  mode: 'QR' | 'KIOSK';
  token: string;
  tableNumber?: string | null;
  branchName: string;
  currency: string;
  /** The branch's rates: the customer sees the total the counter will ask for. */
  taxRateBp: number;
  serviceChargeBp: number;
  categories: ComposerCategory[];
}

export function PublicOrderScreen({
  mode,
  token,
  tableNumber,
  branchName,
  currency,
  taxRateBp,
  serviceChargeBp,
  categories,
}: PublicOrderScreenProps) {
  const { t } = useI18n();
  const [confirmation, setConfirmation] = useState<{ orderNumber: number; totalMinor: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [keys] = useState(createRequestKeys);

  async function submit(payload: SubmitPayload) {
    setError(null);
    const signature = JSON.stringify(payload);
    try {
      const data = await apiFetch<{ order: { orderNumber: number; totalMinor: number } }>('/api/public/orders', {
        method: 'POST',
        headers: { 'idempotency-key': keys.keyFor(signature) },
        body: JSON.stringify({
          ...payload,
          source: mode,
          ...(mode === 'QR' ? { qrToken: token } : { kioskToken: token }),
        }),
      });
      keys.done(signature);
      setConfirmation({ orderNumber: data.order.orderNumber, totalMinor: data.order.totalMinor });
      return { status: 'sent' as const, message: t('public.sent') };
    } catch (caught) {
      const message = errorMessage(caught, t, 'waiter.sendFailed');
      setError(message);
      throw new Error(message);
    }
  }

  if (confirmation) {
    return (
      <main className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-20 text-center">
        <p className="text-4xl">✓</p>
        <h1 className="text-xl font-semibold">{t('public.placed', { number: confirmation.orderNumber })}</h1>
        <p className="text-sm text-neutral-600">
          {branchName}
          {tableNumber ? ` · ${t('common.table')} ${tableNumber}` : ''} · {t('public.placedHint')}
        </p>
        <button
          type="button"
          onClick={() => setConfirmation(null)}
          className="mt-4 rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium"
        >
          {t('public.again')}
        </button>
      </main>
    );
  }

  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-4 px-4 py-6">
      <header>
        <p className="text-xs text-neutral-500">{branchName}</p>
        <h1 className="text-2xl font-semibold">
          {mode === 'QR' ? t('public.table', { number: tableNumber ?? '' }) : t('public.kiosk')}
        </h1>
        <p className="text-sm text-neutral-500">{t('public.payAtCounter')}</p>
      </header>

      {error ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

      <OrderComposer
        categories={categories}
        currency={currency}
        taxRateBp={taxRateBp}
        serviceChargeBp={serviceChargeBp}
        serviceTypes={mode === 'QR' ? ['DINE_IN'] : ['TAKEAWAY', 'DINE_IN']}
        submitLabel={t('composer.place')}
        onSubmit={submit}
      />
    </main>
  );
}
