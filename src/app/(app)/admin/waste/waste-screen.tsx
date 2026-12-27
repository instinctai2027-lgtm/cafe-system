'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { apiFetch } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';
import { errorMessage } from '@/lib/ui/error-message';

const KINDS = ['WASTAGE', 'HOSPITALITY', 'STAFF'] as const;

/**
 * Recording what left the shelf without being sold.
 *
 * The form asks for the item, the quantity in the item's own unit, and which of the
 * three it was, then takes the stock off through the same adjustment path every other
 * change uses - one ledger, one truth.
 */
export function WasteScreen({
  branches,
  branchId,
  days,
  items,
  rows,
}: {
  branches: { id: string; name: string }[];
  branchId: string;
  days: number;
  items: { id: string; name: string; unit: string; quantityMilli: number }[];
  rows: {
    id: string;
    itemName: string;
    unit: string;
    quantityMilli: number;
    kind: string;
    note: string | null;
    createdAt: string;
    actorName: string | null;
  }[];
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [itemId, setItemId] = useState(items[0]?.id ?? '');
  const [quantity, setQuantity] = useState('');
  const [kind, setKind] = useState<string>('WASTAGE');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selected = items.find((item) => item.id === itemId);

  async function save() {
    if (!itemId) return;
    setBusy(true);
    setError(null);
    try {
      const milli = Math.round(Number(quantity.replace(',', '.')) * 1000);
      if (!Number.isFinite(milli) || milli <= 0) throw new Error(t('waste.quantityError'));
      await apiFetch(`/api/inventory/${itemId}/adjust`, {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          deltaMilli: -milli,
          note: note.trim() || undefined,
          reason: 'WASTAGE',
          wasteKind: kind,
        }),
      });
      setQuantity('');
      setNote('');
      router.refresh();
    } catch (caught) {
      setError(errorMessage(caught, t, 'waste.failed'));
    } finally {
      setBusy(false);
    }
  }

  const totals = KINDS.map((value) => ({
    kind: value,
    count: rows.filter((row) => row.kind === value).length,
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('waste.title')}</h1>
          <p className="text-sm text-neutral-500">{t('waste.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          <select
            className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
            value={branchId}
            onChange={(event) => router.push(`/admin/waste?branch=${event.target.value}&days=${days}`)}
          >
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
          <div className="flex rounded-md border border-neutral-300 text-sm">
            {[7, 30, 90].map((option) => (
              <button
                key={option}
                type="button"
                className={`px-3 py-2 ${option === days ? 'bg-neutral-900 text-white' : ''}`}
                onClick={() => router.push(`/admin/waste?branch=${branchId}&days=${option}`)}
              >
                {option} {t('exp.days')}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        {totals.map((entry) => (
          <div key={entry.kind} className="rounded-lg border border-neutral-200 p-4">
            <div className="text-xs text-neutral-500">{t(`waste.kind.${entry.kind}` as Parameters<typeof t>[0])}</div>
            <div className="mt-1 text-lg font-semibold" dir="ltr">
              {entry.count}
            </div>
          </div>
        ))}
      </div>

      <div className="rounded-lg border border-neutral-200 p-4">
        <h2 className="mb-3 text-sm font-semibold">{t('waste.new')}</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-sm">
            <span className="mb-1 block text-xs text-neutral-500">{t('waste.item')}</span>
            <select
              className="w-full rounded-md border border-neutral-300 px-3 py-2"
              value={itemId}
              onChange={(event) => setItemId(event.target.value)}
            >
              {items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-neutral-500">
              {t('waste.quantity')} {selected ? `(${selected.unit})` : ''}
            </span>
            <input
              className="w-full rounded-md border border-neutral-300 px-3 py-2"
              inputMode="decimal"
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
              dir="ltr"
              placeholder="0"
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-neutral-500">{t('waste.kind')}</span>
            <select
              className="w-full rounded-md border border-neutral-300 px-3 py-2"
              value={kind}
              onChange={(event) => setKind(event.target.value)}
            >
              {KINDS.map((value) => (
                <option key={value} value={value}>
                  {t(`waste.kind.${value}` as Parameters<typeof t>[0])}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-neutral-500">{t('waste.note')}</span>
            <input
              className="w-full rounded-md border border-neutral-300 px-3 py-2"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        </div>
        {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}
        <button
          type="button"
          disabled={busy || !itemId || !quantity}
          className="mt-3 rounded-md bg-neutral-900 px-4 py-2 text-sm text-white disabled:opacity-40"
          onClick={save}
        >
          {busy ? t('waste.saving') : t('waste.save')}
        </button>
      </div>

      <div className="overflow-x-auto rounded-lg border border-neutral-200">
        <table className="w-full text-sm">
          <thead className="bg-neutral-50 text-xs text-neutral-500">
            <tr>
              <th className="p-3 text-start">{t('exp.date')}</th>
              <th className="p-3 text-start">{t('waste.item')}</th>
              <th className="p-3 text-start">{t('waste.kind')}</th>
              <th className="p-3 text-start">{t('waste.note')}</th>
              <th className="p-3 text-end">{t('waste.quantity')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td className="p-3 text-neutral-500" colSpan={5}>
                  {t('waste.empty')}
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.id} className="border-t border-neutral-100">
                  <td className="p-3" dir="ltr">
                    {row.createdAt.slice(0, 16).replace('T', ' ')}
                  </td>
                  <td className="p-3">{row.itemName}</td>
                  <td className="p-3">{t(`waste.kind.${row.kind}` as Parameters<typeof t>[0])}</td>
                  <td className="p-3 text-neutral-600">{row.note ?? '—'}</td>
                  <td className="p-3 text-end" dir="ltr">
                    {(row.quantityMilli / 1000).toFixed(2)} {row.unit}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
