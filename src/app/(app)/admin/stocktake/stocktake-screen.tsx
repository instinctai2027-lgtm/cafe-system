'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { apiFetch } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';
import { errorMessage } from '@/lib/ui/error-message';

interface Line {
  id: string;
  inventoryItemId: string;
  name: string;
  unit: string;
  expectedMilli: number;
  countedMilli: number | null;
}

interface OpenCount {
  id: string;
  note: string | null;
  createdAt: string;
  lines: Line[];
}

interface HistoryRow {
  id: string;
  status: string;
  createdAt: string;
  closedAt: string | null;
  counted: number;
  differences: number;
}

/**
 * The count sheet.
 *
 * Every item starts with the books' figure beside an empty box; typing a number is the
 * count. Saving keeps the work so a count can be done in two sittings, and closing
 * settles the differences and closes the count in one step.
 */
export function StocktakeScreen({
  branches,
  branchId,
  open,
  history,
}: {
  branches: { id: string; name: string }[];
  branchId: string;
  open: OpenCount | null;
  history: HistoryRow[];
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function payload() {
    if (!open) return [];
    return open.lines
      .map((line) => {
        const raw = counts[line.inventoryItemId];
        if (raw === undefined) return null;
        if (raw.trim() === '') return { inventoryItemId: line.inventoryItemId, countedMilli: null };
        const value = Math.round(Number(raw.replace(',', '.')) * 1000);
        if (!Number.isFinite(value) || value < 0) return null;
        return { inventoryItemId: line.inventoryItemId, countedMilli: value };
      })
      .filter((entry): entry is { inventoryItemId: string; countedMilli: number | null } => entry !== null);
  }

  async function start() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/api/stocktakes', { method: 'POST', body: JSON.stringify({ branchId }) });
      router.refresh();
    } catch (caught) {
      setError(errorMessage(caught, t, 'stock.failed'));
    } finally {
      setBusy(false);
    }
  }

  async function act(action: 'save' | 'close') {
    if (!open) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await apiFetch<{ adjusted?: number; differences?: number }>(
        `/api/stocktakes/${open.id}`,
        { method: 'PATCH', body: JSON.stringify({ branchId, action, counts: payload() }) },
      );
      if (action === 'close') {
        setMessage(
          `${t('stock.closedWith')} ${result.differences ?? 0} ${t('stock.differences')}`,
        );
        setCounts({});
      } else {
        setMessage(t('stock.saved'));
      }
      router.refresh();
    } catch (caught) {
      setError(errorMessage(caught, t, 'stock.failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('stock.title')}</h1>
          <p className="text-sm text-neutral-500">{t('stock.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          {branches.length > 1 ? (
            <select
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
              value={branchId}
              onChange={(event) => router.push(`/admin/stocktake?branch=${event.target.value}`)}
            >
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </select>
          ) : null}
          {!open ? (
            <button
              type="button"
              className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white disabled:opacity-40"
              disabled={busy}
              onClick={start}
            >
              {t('stock.start')}
            </button>
          ) : null}
        </div>
      </div>

      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      {message ? <p className="text-sm text-green-700">{message}</p> : null}

      {open ? (
        <div className="space-y-3">
          <p className="rounded-md bg-neutral-50 p-3 text-xs text-neutral-600">
            {t('stock.openSince')} {open.createdAt.slice(0, 16).replace('T', ' ')}
          </p>
          <div className="overflow-x-auto rounded-lg border border-neutral-200">
            <table className="w-full text-sm">
              <thead className="bg-neutral-50 text-xs text-neutral-500">
                <tr>
                  <th className="p-3 text-start">{t('waste.item')}</th>
                  <th className="p-3 text-end">{t('stock.expected')}</th>
                  <th className="p-3 text-end">{t('stock.counted')}</th>
                </tr>
              </thead>
              <tbody>
                {open.lines.map((line) => {
                  const raw = counts[line.inventoryItemId] ?? (line.countedMilli !== null ? String(line.countedMilli / 1000) : '');
                  const counted = raw.trim() === '' ? null : Math.round(Number(raw.replace(',', '.')) * 1000);
                  const differs = counted !== null && Number.isFinite(counted) && counted !== line.expectedMilli;
                  return (
                    <tr key={line.id} className="border-t border-neutral-100">
                      <td className="p-3">{line.name}</td>
                      <td className="p-3 text-end text-neutral-600" dir="ltr">
                        {(line.expectedMilli / 1000).toFixed(2)} {line.unit}
                      </td>
                      <td className="p-3 text-end">
                        <input
                          className={`w-28 rounded-md border px-2 py-1.5 text-end ${differs ? 'border-amber-400 bg-amber-50' : 'border-neutral-300'}`}
                          inputMode="decimal"
                          value={raw}
                          dir="ltr"
                          onChange={(event) =>
                            setCounts((previous) => ({ ...previous, [line.inventoryItemId]: event.target.value }))
                          }
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              className="rounded-md border border-neutral-300 px-4 py-2 text-sm disabled:opacity-40"
              disabled={busy}
              onClick={() => act('save')}
            >
              {t('stock.save')}
            </button>
            <button
              type="button"
              className="rounded-md bg-neutral-900 px-4 py-2 text-sm text-white disabled:opacity-40"
              disabled={busy}
              onClick={() => act('close')}
            >
              {t('stock.close')}
            </button>
          </div>
          <p className="text-xs text-neutral-500">{t('stock.closeHint')}</p>
        </div>
      ) : (
        <p className="rounded-lg border border-neutral-200 p-6 text-center text-sm text-neutral-500">
          {t('stock.noOpen')}
        </p>
      )}

      <div>
        <h2 className="mb-2 text-sm font-semibold">{t('stock.history')}</h2>
        <div className="overflow-x-auto rounded-lg border border-neutral-200">
          <table className="w-full text-sm">
            <thead className="bg-neutral-50 text-xs text-neutral-500">
              <tr>
                <th className="p-3 text-start">{t('exp.date')}</th>
                <th className="p-3 text-start">{t('stock.status')}</th>
                <th className="p-3 text-end">{t('stock.countedItems')}</th>
                <th className="p-3 text-end">{t('stock.differences')}</th>
              </tr>
            </thead>
            <tbody>
              {history.length === 0 ? (
                <tr>
                  <td className="p-3 text-neutral-500" colSpan={4}>
                    {t('stock.noHistory')}
                  </td>
                </tr>
              ) : (
                history.map((row) => (
                  <tr key={row.id} className="border-t border-neutral-100">
                    <td className="p-3" dir="ltr">
                      {row.createdAt.slice(0, 16).replace('T', ' ')}
                    </td>
                    <td className="p-3">{row.status === 'OPEN' ? t('stock.open') : t('stock.done')}</td>
                    <td className="p-3 text-end" dir="ltr">
                      {row.counted}
                    </td>
                    <td className="p-3 text-end" dir="ltr">
                      {row.differences}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
