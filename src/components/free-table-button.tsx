'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ApiError, apiFetch } from '@/lib/ui/api';
import { errorMessage } from '@/lib/ui/error-message';

import { useI18n } from '@/lib/i18n/client';
import { formatMoney } from '@/lib/ui/format';
import { PasswordField } from '@/components/password-field';

/**
 * Free a table by hand.
 *
 * The first tap asks the server without a PIN. When an order on that table still
 * owes money, the server answers MANAGER_APPROVAL_REQUIRED and this screen says
 * exactly what is open, then asks for the PIN before cancelling it. Nothing is
 * freed on the first tap in that case.
 */
export function FreeTableButton({
  tableId,
  tableNumber,
  currency,
}: {
  tableId: string;
  tableNumber: string;
  currency: string;
}) {
  const router = useRouter();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<{ orderNumber: number; dueMinor: number } | null>(null);

  async function send(managerPin?: string) {
    setBusy(true);
    setMessage(null);
    try {
      await apiFetch<{ freed: boolean; cancelledOrders: number[] }>(`/api/tables/${tableId}/release`, {
        method: 'POST',
        body: JSON.stringify(managerPin ? { managerPin } : {}),
      });
      setOpen(false);
      setBlocked(null);
      setPin('');
      router.refresh();
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'MANAGER_APPROVAL_REQUIRED') {
        const orderNumber = Number(caught.details.find((detail) => detail.field === 'orderNumber')?.message ?? 0);
        const dueMinor = Number(caught.details.find((detail) => detail.field === 'dueMinor')?.message ?? 0);
        setBlocked({ orderNumber, dueMinor });
        setOpen(true);
        setMessage(null);
      } else if (caught instanceof ApiError) {
        setMessage(errorMessage(caught, t, 'waiter.sendFailed'));
        setOpen(true);
      } else {
        setMessage(t('waiter.sendFailed'));
        setOpen(true);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOpen(true);
          setBlocked(null);
          void send();
        }}
        className="rounded-md border border-neutral-300 px-2 py-1 text-[11px] font-medium text-neutral-700 hover:border-neutral-900"
      >
        {t('waiter.freeTable')}
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-30 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-6"
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          <div className="flex w-full max-w-md flex-col gap-3 rounded-t-2xl bg-white p-4 sm:rounded-2xl">
            <h3 className="text-base font-semibold">{t('waiter.freeTableTitle', { table: tableNumber })}</h3>
            {blocked ? (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                {t('waiter.freeTableOpen', {
                  order: String(blocked.orderNumber),
                  due: formatMoney(blocked.dueMinor, currency),
                })}
              </p>
            ) : message ? (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{message}</p>
            ) : (
              <p className="text-sm text-neutral-600">{t('waiter.freeTableClean')}</p>
            )}

            {blocked ? (
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-neutral-600">{t('waiter.freeTablePin')}</span>
                <PasswordField
                  value={pin}
                  onChange={(event) => setPin(event.target.value.replace(/[^0-9]/g, '').slice(0, 8))}
                  inputMode="numeric"
                  autoComplete="off"
                  wrapperClassName="inline-block"
                  className="w-32 rounded-lg border border-neutral-300 px-3 py-2 text-center tracking-widest"
                />
              </label>
            ) : null}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  setOpen(false);
                  setBlocked(null);
                  setPin('');
                  setMessage(null);
                }}
                className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={busy || (blocked !== null && pin.length < 4)}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  void send(blocked ? pin : undefined);
                }}
                className="rounded-lg bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {blocked ? t('waiter.freeTableConfirmWithPin') : t('waiter.freeTableConfirm')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
