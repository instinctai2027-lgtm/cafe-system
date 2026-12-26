'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

import { apiFetch } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';
import { errorMessage } from '@/lib/ui/error-message';

export interface BranchTable {
  id: string;
  tableNumber: string;
  floor: string;
  zone: string | null;
  capacity: number;
}

/**
 * The tables of one branch.
 *
 * Adding a table mints its code on the server, so the QR that gets printed later
 * is the only thing that carries it. Re-issuing that code is here too, because a
 * lost or photographed code has to be replaceable without touching the database.
 */
export function TablesAdmin({ branchId, tables }: { branchId: string; tables: BranchTable[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [form, setForm] = useState({ tableNumber: '', floor: 'Ground', capacity: '2' });

  function add() {
    setMessage(null);
    startTransition(async () => {
      try {
        await apiFetch('/api/tables', {
          method: 'POST',
          body: JSON.stringify({
            branchId,
            tableNumber: form.tableNumber.trim(),
            floor: form.floor.trim() || 'Ground',
            capacity: Math.max(1, Math.round(Number(form.capacity) || 2)),
          }),
        });
        setForm({ tableNumber: '', floor: form.floor, capacity: '2' });
        setMessage(t('tables.added'));
        router.refresh();
      } catch (caught) {
        setMessage(errorMessage(caught, t, 'tables.addFailed'));
      }
    });
  }

  function rotate(tableId: string) {
    startTransition(async () => {
      try {
        await apiFetch(`/api/tables/${tableId}`, {
          method: 'PATCH',
          body: JSON.stringify({ rotateToken: true }),
        });
        setMessage(t('tables.tokenRotated'));
        router.refresh();
      } catch (caught) {
        setMessage(errorMessage(caught, t, 'tables.addFailed'));
      }
    });
  }

  return (
    <div className="flex flex-col gap-2 border-t border-neutral-100 px-3 py-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{t('tables.title')}</p>
      <div className="flex flex-wrap gap-1.5">
        {tables.length === 0 ? (
          <span className="text-xs text-neutral-400">{t('tables.none')}</span>
        ) : (
          tables.map((table) => (
            <span
              key={table.id}
              className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 py-1.5 text-sm"
            >
              {table.tableNumber}
              <button
                type="button"
                disabled={pending}
                onClick={() => rotate(table.id)}
                className="text-[11px] text-neutral-500 underline disabled:opacity-50"
              >
                {t('tables.reissue')}
              </button>
            </span>
          ))
        )}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-neutral-500">{t('tables.number')}</span>
          <input
            className="w-24 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
            value={form.tableNumber}
            onChange={(event) => setForm({ ...form, tableNumber: event.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-neutral-500">{t('tables.floor')}</span>
          <input
            className="w-28 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
            value={form.floor}
            onChange={(event) => setForm({ ...form, floor: event.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-neutral-500">{t('tables.capacity')}</span>
          <input
            className="w-16 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
            inputMode="numeric"
            value={form.capacity}
            onChange={(event) => setForm({ ...form, capacity: event.target.value })}
          />
        </label>
        <button
          type="button"
          disabled={pending || form.tableNumber.trim().length === 0}
          onClick={add}
          className="rounded-md border border-neutral-900 bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {t('tables.add')}
        </button>
        {message ? <span className="text-xs text-neutral-500">{message}</span> : null}
      </div>
    </div>
  );
}
