'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';
import { errorMessage } from '@/lib/ui/error-message';

export interface ManagerCallView {
  id: string;
  branchId: string;
  calledByName: string;
  note: string | null;
  status: 'OPEN' | 'ACKNOWLEDGED';
  createdAt: string;
}

/**
 * The two halves of one feature, side by side in the header.
 *
 * A member of staff gets a button that calls the branch manager and asks for
 * confirmation first, so a mis-tap on a tablet does not page anybody. The manager
 * gets the list of open calls, with who called and when, and a button that marks
 * the call received - it stays in the header until they press it, because the
 * whole point is that the manager may not be looking when the call is made.
 *
 * Both poll, for the same reason the kitchen does: a header that only refreshes on
 * navigation would be a notification the manager never receives.
 */
export function ManagerCalls({
  branchId,
  canCall,
  canAnswer,
  openCount,
}: {
  branchId: string;
  canCall: boolean;
  canAnswer: boolean;
  openCount: number;
}) {
  const { t } = useI18n();
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [calls, setCalls] = useState<ManagerCallView[]>([]);
  const [showList, setShowList] = useState(false);

  const load = useCallback(async () => {
    if (!canAnswer) return;
    try {
      const data = await apiFetch<{ calls: ManagerCallView[] }>(`/api/manager-calls?branch=${branchId}`);
      setCalls(data.calls);
    } catch {
      // A header poll must never raise an error of its own.
    }
  }, [canAnswer, branchId]);

  useEffect(() => {
    if (!canAnswer) return;
    void load();
    const timer = setInterval(() => void load(), 15_000);
    return () => clearInterval(timer);
  }, [canAnswer, load]);

  async function raise(): Promise<void> {
    setBusy(true);
    setMessage(null);
    try {
      await apiFetch('/api/manager-calls', {
        method: 'POST',
        body: JSON.stringify({ branchId }),
      });
      setConfirming(false);
      setMessage(t('call.sent'));
    } catch (caught) {
      setMessage(errorMessage(caught, t, 'call.failed'));
    } finally {
      setBusy(false);
    }
  }

  async function acknowledge(callId: string): Promise<void> {
    setBusy(true);
    try {
      await apiFetch('/api/manager-calls', { method: 'PATCH', body: JSON.stringify({ callId }) });
      await load();
    } catch (caught) {
      setMessage(errorMessage(caught, t, 'call.failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {canCall ? (
        confirming ? (
          <span className="flex items-center gap-1 rounded-md bg-amber-50 px-2 py-1 text-xs text-amber-900 ring-1 ring-amber-200">
            {t('call.confirm')}
            <button
              type="button"
              disabled={busy}
              onClick={() => void raise()}
              className="rounded bg-neutral-900 px-2 py-0.5 text-white disabled:opacity-50"
            >
              {t('call.yes')}
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="rounded px-2 py-0.5 ring-1 ring-amber-300">
              {t('common.cancel')}
            </button>
          </span>
        ) : (
          <button
            type="button"
            onClick={() => {
              setMessage(null);
              setConfirming(true);
            }}
            className="rounded-md border border-neutral-300 px-2.5 py-1 text-xs font-medium"
          >
            {t('call.button')}
          </button>
        )
      ) : null}

      {canAnswer ? (
        <button
          type="button"
          onClick={() => setShowList((current) => !current)}
          className={`rounded-md px-2.5 py-1 text-xs font-medium ${
            openCount > 0 ? 'bg-red-600 text-white' : 'border border-neutral-300'
          }`}
        >
          {openCount > 0 ? t('call.openCount', { count: openCount }) : t('call.none')}
        </button>
      ) : null}

      {message ? <span className="text-xs text-neutral-600">{message}</span> : null}

      {showList && canAnswer ? (
        <div className="absolute top-14 z-20 w-72 rounded-xl border border-neutral-200 bg-white p-2 shadow-lg">
          {calls.length === 0 ? (
            <p className="p-2 text-xs text-neutral-500">{t('call.empty')}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {calls.map((call) => (
                <li key={call.id} className="flex items-center justify-between gap-2 rounded-lg bg-neutral-50 px-2 py-1.5">
                  <span className="flex flex-col">
                    <span className="text-xs font-medium">{call.calledByName}</span>
                    <span className="text-[11px] text-neutral-500">
                      {new Date(call.createdAt).toLocaleTimeString('ar-EG-u-nu-latn', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void acknowledge(call.id)}
                    className="rounded bg-neutral-900 px-2 py-1 text-[11px] text-white disabled:opacity-50"
                  >
                    {t('call.ack')}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
