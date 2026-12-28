'use client';

import { createRequestKeys } from '@/lib/request-key';
import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { apiFetch } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';
import { errorMessage } from '@/lib/ui/error-message';
import { formatMoney } from '@/lib/ui/format';

export interface RefundablePayment {
  id: string;
  orderNumber: number;
  method: string;
  amountMinor: number;
  refundedMinor: number;
  createdAt: string;
}

/**
 * Refunds.
 *
 * Money going back is a manager's decision: each row asks for the amount, a
 * reason, and the manager's PIN, and the server checks the PIN before it writes
 * anything. The list only carries payments that still have something to refund,
 * so the screen cannot offer money that has already gone back.
 */
export function RefundScreen({
  payments,
  currency,
}: {
  payments: RefundablePayment[];
  currency: string;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [keys] = useState(createRequestKeys);
  const [openId, setOpenId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  function start(payment: RefundablePayment): void {
    setOpenId(payment.id);
    setAmount(((payment.amountMinor - payment.refundedMinor) / 100).toFixed(2));
    setReason('');
    setPin('');
    setNotice(null);
  }

  async function submit(payment: RefundablePayment): Promise<void> {
    const amountMinor = Math.round(Number(amount) * 100) || 0;
    if (amountMinor <= 0) return;
    setBusy(true);
    setNotice(null);
    const signature = `${payment.id}:${payment.refundedMinor}:${amountMinor}`;
    try {
      await apiFetch(`/api/payments/${payment.id}/refund`, {
        method: 'POST',
        headers: { 'idempotency-key': keys.keyFor(signature) },
        body: JSON.stringify({
          amountMinor,
          managerPin: pin,
          ...(reason.trim() ? { reason: reason.trim() } : {}),
        }),
      });
      keys.done(signature);
      setOpenId(null);
      setNotice({ tone: 'ok', text: t('refunds.done', { amount: formatMoney(amountMinor, currency) }) });
      router.refresh();
    } catch (caught) {
      setNotice({ tone: 'error', text: errorMessage(caught, t, 'refunds.failed') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {notice ? (
        <p
          className={`rounded-lg border px-3 py-2 text-sm ${
            notice.tone === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          {notice.text}
        </p>
      ) : null}

      {payments.length === 0 ? (
        <p className="rounded-xl border border-neutral-200 bg-white p-4 text-sm text-neutral-500">
          {t('refunds.none')}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {payments.map((payment) => {
            const remainingMinor = payment.amountMinor - payment.refundedMinor;
            return (
              <li key={payment.id} className="rounded-xl border border-neutral-200 bg-white p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
                    <span className="font-semibold">
                      {t('refunds.order')} {payment.orderNumber}
                    </span>
                    <span className="text-neutral-600">{t(`payment.${payment.method}` as 'payment.CASH')}</span>
                    <span className="text-neutral-500">
                      {new Date(payment.createdAt).toLocaleString('en-GB', {
                        day: '2-digit',
                        month: '2-digit',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-sm">
                    <span>
                      {t('refunds.refundable')}: <bdi className="font-medium">{formatMoney(remainingMinor, currency)}</bdi>
                    </span>
                    <button
                      type="button"
                      onClick={() => (openId === payment.id ? setOpenId(null) : start(payment))}
                      className="rounded-md border border-neutral-900 px-2.5 py-1 text-xs font-medium"
                    >
                      {t('refunds.action')}
                    </button>
                  </div>
                </div>

                {openId === payment.id ? (
                  <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-neutral-100 pt-3">
                    <label className="flex flex-col gap-0.5 text-[10px] text-neutral-500">
                      {t('refunds.amount')}
                      <input
                        className="w-28 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                        inputMode="decimal"
                        value={amount}
                        onChange={(event) => setAmount(event.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-0.5 text-[10px] text-neutral-500">
                      {t('refunds.reason')}
                      <input
                        className="w-56 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                        value={reason}
                        onChange={(event) => setReason(event.target.value.slice(0, 280))}
                      />
                    </label>
                    <label className="flex flex-col gap-0.5 text-[10px] text-neutral-500">
                      {t('refunds.pin')}
                      <input
                        className="w-24 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                        inputMode="numeric"
                        value={pin}
                        onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
                      />
                    </label>
                    <button
                      type="button"
                      disabled={busy || pin.length < 4 || amount === ''}
                      onClick={() => void submit(payment)}
                      className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                    >
                      {t('refunds.submit')}
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
