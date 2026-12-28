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
  status?: string;
}

interface EditForm {
  tableNumber: string;
  floor: string;
  zone: string;
  capacity: string;
}

/**
 * The tables of one branch.
 *
 * Adding a table mints its code on the server, so the QR that gets printed later
 * is the only thing that carries it. Re-issuing that code is here too, because a
 * lost or photographed code has to be replaceable without touching the database.
 *
 * A table can be renamed, moved to another floor or zone and re-seated, and it
 * can be removed. Removing is refused by the server while somebody is sitting at
 * the table or an order on it is still open, so the money never loses its table;
 * the screen says which of the two it was in the reader's language.
 */
export function TablesAdmin({ branchId, tables }: { branchId: string; tables: BranchTable[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [form, setForm] = useState({ tableNumber: '', floor: 'Ground', capacity: '2' });
  const [editing, setEditing] = useState<(EditForm & { id: string }) | null>(null);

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

  function save() {
    if (!editing) return;
    const table = editing;
    setMessage(null);
    if (table.tableNumber.trim().length === 0) {
      setMessage(t('tables.numberRequired'));
      return;
    }
    const capacity = Math.round(Number(table.capacity));
    if (!Number.isFinite(capacity) || capacity < 1 || capacity > 40) {
      setMessage(t('tables.capacityInvalid'));
      return;
    }
    startTransition(async () => {
      try {
        await apiFetch(`/api/tables/${table.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            tableNumber: table.tableNumber.trim(),
            floor: table.floor.trim() || 'Ground',
            zone: table.zone.trim() || null,
            capacity,
          }),
        });
        setEditing(null);
        setMessage(t('tables.updated'));
        router.refresh();
      } catch (caught) {
        setMessage(errorMessage(caught, t, 'tables.updateFailed'));
      }
    });
  }

  function remove(table: BranchTable) {
    if (!window.confirm(t('tables.confirmDelete', { name: table.tableNumber }))) return;
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await apiFetch<{ deleted: boolean; hidden: boolean }>(`/api/tables/${table.id}`, {
          method: 'DELETE',
        });
        setMessage(result.hidden ? t('tables.hidden') : t('tables.deleted'));
        router.refresh();
      } catch (caught) {
        setMessage(errorMessage(caught, t, 'tables.deleteFailed'));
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
      {message ? <p className="rounded-lg bg-neutral-100 px-3 py-2 text-xs text-neutral-700">{message}</p> : null}
      <div className="flex flex-wrap gap-1.5">
        {tables.length === 0 ? (
          <span className="text-xs text-neutral-400">{t('tables.none')}</span>
        ) : (
          tables.map((table) => (
            <span
              key={table.id}
              className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-neutral-200 bg-neutral-50 px-2.5 py-1.5 text-sm"
            >
              <span className="font-medium">{table.tableNumber}</span>
              <span className="text-[11px] text-neutral-500">
                {t('tables.seats', { count: table.capacity })} · {table.zone || table.floor}
              </span>
              {table.status === 'OCCUPIED' ? (
                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-800">{t('tables.occupied')}</span>
              ) : null}
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  setEditing({
                    id: table.id,
                    tableNumber: table.tableNumber,
                    floor: table.floor,
                    zone: table.zone ?? '',
                    capacity: String(table.capacity),
                  })
                }
                className="text-[11px] text-neutral-600 underline disabled:opacity-50"
              >
                {t('tables.edit')}
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => remove(table)}
                className="text-[11px] text-red-600 underline disabled:opacity-50"
              >
                {t('tables.delete')}
              </button>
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

      {editing ? (
        <div className="flex flex-wrap items-end gap-2 rounded-lg border border-neutral-200 bg-white p-2">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-neutral-500">{t('tables.number')}</span>
            <input
              className="w-24 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
              value={editing.tableNumber}
              onChange={(event) => setEditing({ ...editing, tableNumber: event.target.value })}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-neutral-500">{t('tables.floor')}</span>
            <input
              className="w-28 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
              value={editing.floor}
              onChange={(event) => setEditing({ ...editing, floor: event.target.value })}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-neutral-500">{t('tables.zone')}</span>
            <input
              className="w-28 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
              value={editing.zone}
              onChange={(event) => setEditing({ ...editing, zone: event.target.value })}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-neutral-500">{t('tables.capacity')}</span>
            <input
              className="w-16 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
              inputMode="numeric"
              value={editing.capacity}
              onChange={(event) => setEditing({ ...editing, capacity: event.target.value })}
            />
          </label>
          <button
            type="button"
            disabled={pending}
            onClick={save}
            className="rounded-md border border-neutral-900 bg-neutral-900 px-3 py-2 text-xs font-medium text-white disabled:opacity-50"
          >
            {t('tables.save')}
          </button>
          <button
            type="button"
            onClick={() => setEditing(null)}
            className="rounded-md border border-neutral-300 px-3 py-2 text-xs"
          >
            {t('common.cancel')}
          </button>
        </div>
      ) : null}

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
      </div>
    </div>
  );
}
