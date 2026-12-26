'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { apiFetch } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';
import { errorMessage } from '@/lib/ui/error-message';

interface Item {
  id: string;
  name: string;
  sku: string;
  unit: string;
  quantityMilli: number;
  lowStockThresholdMilli: number;
  isLow: boolean;
}

interface LedgerRow {
  id: string;
  deltaMilli: number;
  balanceAfterMilli: number;
  reason: string;
  note: string | null;
  createdAt: string;
}

const UNITS: Record<string, string> = { GRAM: 'unit.gram', KILOGRAM: 'unit.kilogram', MILLILITRE: 'unit.millilitre', LITRE: 'unit.litre', PIECE: 'unit.piece' };

/**
 * Stock, one item at a time.
 *
 * The adjustment asks what kind of change it is - a delivery, a wastage, or a
 * correction - because the three answer different questions later. A wastage is
 * money lost, a delivery is money spent, and a correction is somebody fixing a
 * count; lumping them together would hide all three.
 */
export function InventoryScreen({
  branches,
  branchId,
  items,
  ledger,
}: {
  branches: { id: string; name: string }[];
  branchId: string;
  items: Item[];
  ledger: LedgerRow[];
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [openId, setOpenId] = useState<string | null>(null);
  const [kind, setKind] = useState<'RESTOCK' | 'WASTAGE' | 'ADJUST'>('RESTOCK');
  const [quantity, setQuantity] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const unitLabel = (unit: string) => {
    const key = UNITS[unit] as Parameters<typeof t>[0] | undefined;
    return key ? t(key) : unit;
  };

  const quantityText = (milli: number) => (milli / 1000).toFixed(milli % 1000 === 0 ? 0 : 3);

  async function save(item: Item): Promise<void> {
    const units = Number(quantity);
    if (!Number.isFinite(units) || units <= 0) {
      setNotice({ tone: 'error', text: t('inv.enterQuantity') });
      return;
    }
    const sign = kind === 'RESTOCK' ? 1 : -1;
    setBusy(true);
    setNotice(null);
    try {
      await apiFetch(`/api/inventory/${item.id}/adjust`, {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          deltaMilli: Math.round(units * 1000) * sign,
          ...(note.trim() ? { note: `${kind === 'WASTAGE' ? t('inv.wastage') : kind === 'RESTOCK' ? t('inv.restock') : t('inv.adjust')}: ${note.trim()}` } : {}),
        }),
      });
      setNotice({ tone: 'ok', text: t('inv.saved') });
      setQuantity('');
      setNote('');
      router.refresh();
    } catch (caught) {
      setNotice({ tone: 'error', text: errorMessage(caught, t, 'inv.failed') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">{t('inv.title')}</h1>
          <p className="text-sm text-neutral-500">{t('inv.subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {branches.map((entry) => (
            <a
              key={entry.id}
              href={`/admin/inventory?branch=${entry.id}`}
              className={`rounded-lg border px-3 py-1.5 text-sm ${
                entry.id === branchId ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300'
              }`}
            >
              {entry.name}
            </a>
          ))}
        </div>
      </header>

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

      {items.length === 0 ? (
        <p className="rounded-xl border border-neutral-200 bg-white p-4 text-sm text-neutral-500">{t('inv.none')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((item) => {
            return (
              <li key={item.id} className="rounded-xl border border-neutral-200 bg-white p-3">
                <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                  <div className="flex flex-wrap items-baseline gap-3">
                    <span className="font-semibold">{item.name}</span>
                    <span className="text-xs text-neutral-400">{item.sku}</span>
                    {item.isLow ? (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                        {t('inv.low')}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-4">
                    <span>
                      {quantityText(item.quantityMilli)} {unitLabel(item.unit)}
                    </span>
                    <span className="text-xs text-neutral-500">
                      {t('inv.reorderAt')}: {quantityText(item.lowStockThresholdMilli)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setOpenId(openId === item.id ? null : item.id)}
                      className="rounded-md border border-neutral-300 px-2.5 py-1 text-xs"
                    >
                      {openId === item.id ? t('inv.close') : t('inv.adjust')}
                    </button>
                  </div>
                </div>

                {openId === item.id ? (
                  <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-neutral-100 pt-3">
                    <label className="flex flex-col gap-0.5 text-[10px] text-neutral-500">
                      {t('inv.kind')}
                      <select
                        value={kind}
                        onChange={(event) => setKind(event.target.value as 'RESTOCK' | 'WASTAGE' | 'ADJUST')}
                        className="rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                      >
                        <option value="RESTOCK">{t('inv.restock')}</option>
                        <option value="WASTAGE">{t('inv.wastage')}</option>
                        <option value="ADJUST">{t('inv.adjust')}</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-0.5 text-[10px] text-neutral-500">
                      {t('inv.quantity')} ({unitLabel(item.unit)})
                      <input
                        className="w-24 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                        inputMode="decimal"
                        value={quantity}
                        onChange={(event) => setQuantity(event.target.value)}
                      />
                    </label>
                    <label className="flex flex-col gap-0.5 text-[10px] text-neutral-500">
                      {t('inv.note')}
                      <input
                        className="w-56 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                        value={note}
                        onChange={(event) => setNote(event.target.value.slice(0, 200))}
                      />
                    </label>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void save(item)}
                      className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                    >
                      {t('inv.save')}
                    </button>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <section className="rounded-xl border border-neutral-200 bg-white p-3">
        <h2 className="text-sm font-semibold">{t('inv.ledger')}</h2>
        <p className="text-xs text-neutral-500">{t('inv.ledgerHint')}</p>
        <ul className="mt-2 divide-y divide-neutral-100 text-xs">
          {ledger.length === 0 ? (
            <li className="py-2 text-neutral-500">{t('inv.noMovements')}</li>
          ) : (
            ledger.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span className="text-neutral-500">
                  <bdi>
                    {new Date(row.createdAt).toLocaleString('en-GB', {
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </bdi>
                </span>
                <span>{t(`inv.reason.${row.reason}` as 'inv.reason.RESTOCK')}</span>
                <span className="text-neutral-600">{row.note ?? ''}</span>
                <bdi className={row.deltaMilli > 0 ? 'text-green-700' : 'text-red-700'}>
                  {row.deltaMilli > 0 ? '+' : '−'}
                  {(Math.abs(row.deltaMilli) / 1000).toFixed(Math.abs(row.deltaMilli) % 1000 === 0 ? 0 : 3)}
                </bdi>
              </li>
            ))
          )}
        </ul>
      </section>
    </main>
  );
}
