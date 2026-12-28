'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { apiFetch } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';
import { errorMessage } from '@/lib/ui/error-message';
import { formatMoney } from '@/lib/ui/format';

const CATEGORIES = [
  'OPERATING',
  'PURCHASES',
  'SALARIES',
  'RENT',
  'UTILITIES',
  'MAINTENANCE',
  'MARKETING',
  'OTHER',
] as const;

interface Summary {
  salesMinor: number;
  orderCount: number;
  expensesMinor: number;
  ownerDrawMinor: number;
  netMinor: number;
  byCategory: { category: string; amountMinor: number }[];
  days: { day: string; salesMinor: number; expensesMinor: number }[];
}

interface ExpenseRow {
  id: string;
  category: string;
  description: string;
  amountMinor: number;
  currency: string;
  spentAt: string;
  paidVia: string | null;
  receiptRef: string | null;
  isOwnerDraw: boolean;
}

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Expenses, and the profit they leave behind.
 *
 * The form asks for the two things a person can answer without looking anything up -
 * what it was and how much - and keeps the rest optional. The drawing switch is there
 * because money the owner takes out is not a cost, and the report treats it separately.
 */
export function ExpensesScreen({
  branches,
  branchId,
  days,
  currency,
  summary,
  expenses,
}: {
  branches: { id: string; name: string }[];
  branchId: string;
  days: number;
  currency: string;
  summary: Summary;
  expenses: ExpenseRow[];
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [category, setCategory] = useState<string>('OPERATING');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [spentAt, setSpentAt] = useState(today());
  const [paidVia, setPaidVia] = useState('');
  const [isOwnerDraw, setIsOwnerDraw] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const money = (minor: number) => formatMoney(minor, currency);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const amountMinor = Math.round(Number(amount.replace(',', '.')) * 100);
      await apiFetch('/api/expenses', {
        method: 'POST',
        body: JSON.stringify({
          branchId,
          category,
          description,
          amountMinor,
          spentAt: new Date(`${spentAt}T12:00:00`).toISOString(),
          paidVia: paidVia || undefined,
          isOwnerDraw,
        }),
      });
      setDescription('');
      setAmount('');
      setPaidVia('');
      setIsOwnerDraw(false);
      router.refresh();
    } catch (caught) {
      setError(errorMessage(caught, t, 'exp.failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('exp.title')}</h1>
          <p className="text-sm text-neutral-500">{t('exp.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2">
          <select
            className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
            value={branchId}
            onChange={(event) => router.push(`/admin/expenses?branch=${event.target.value}&days=${days}`)}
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
                onClick={() => router.push(`/admin/expenses?branch=${branchId}&days=${option}`)}
              >
                {option} {t('exp.days')}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: t('exp.sales'), value: money(summary.salesMinor), hint: `${summary.orderCount} ${t('exp.orders')}` },
          { label: t('exp.expenses'), value: money(summary.expensesMinor), hint: `${summary.byCategory.length} ${t('exp.categories')}` },
          { label: t('exp.net'), value: money(summary.netMinor), hint: t('exp.netHint') },
          { label: t('exp.draws'), value: money(summary.ownerDrawMinor), hint: t('exp.drawsHint') },
        ].map((card) => (
          <div key={card.label} className="rounded-lg border border-neutral-200 p-4">
            <div className="text-xs text-neutral-500">{card.label}</div>
            <div className="mt-1 text-lg font-semibold" dir="ltr">
              {card.value}
            </div>
            <div className="text-xs text-neutral-500">{card.hint}</div>
          </div>
        ))}
      </div>

      <p className="rounded-md bg-neutral-50 p-3 text-xs text-neutral-600">{t('exp.note')}</p>

      <div className="rounded-lg border border-neutral-200 p-4">
        <h2 className="mb-3 text-sm font-semibold">{t('exp.new')}</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <label className="text-sm">
            <span className="mb-1 block text-xs text-neutral-500">{t('exp.category')}</span>
            <select
              className="w-full rounded-md border border-neutral-300 px-3 py-2"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            >
              {CATEGORIES.map((value) => (
                <option key={value} value={value}>
                  {t(`exp.cat.${value}` as Parameters<typeof t>[0])}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-neutral-500">{t('exp.description')}</span>
            <input
              className="w-full rounded-md border border-neutral-300 px-3 py-2"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t('exp.descriptionHint')}
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-neutral-500">{t('exp.amount')}</span>
            <input
              className="w-full rounded-md border border-neutral-300 px-3 py-2"
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              placeholder="0.00"
              dir="ltr"
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-neutral-500">{t('exp.date')}</span>
            <input
              type="date"
              className="w-full rounded-md border border-neutral-300 px-3 py-2"
              value={spentAt}
              onChange={(event) => setSpentAt(event.target.value)}
              dir="ltr"
            />
          </label>
          <label className="text-sm">
            <span className="mb-1 block text-xs text-neutral-500">{t('exp.paidVia')}</span>
            <input
              className="w-full rounded-md border border-neutral-300 px-3 py-2"
              value={paidVia}
              onChange={(event) => setPaidVia(event.target.value)}
              placeholder={t('exp.paidViaHint')}
            />
          </label>
          <label className="flex items-end gap-2 pb-2 text-sm">
            <input
              type="checkbox"
              checked={isOwnerDraw}
              onChange={(event) => setIsOwnerDraw(event.target.checked)}
            />
            <span>{t('exp.ownerDraw')}</span>
          </label>
        </div>
        {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}
        <button
          type="button"
          disabled={busy || description.trim().length < 2 || !amount}
          className="mt-3 rounded-md bg-neutral-900 px-4 py-2 text-sm text-white disabled:opacity-40"
          onClick={save}
        >
          {busy ? t('exp.saving') : t('exp.save')}
        </button>
      </div>

      <div className="overflow-x-auto rounded-lg border border-neutral-200">
        <table className="w-full text-sm">
          <thead className="bg-neutral-50 text-xs text-neutral-500">
            <tr>
              <th className="p-3 text-start">{t('exp.date')}</th>
              <th className="p-3 text-start">{t('exp.description')}</th>
              <th className="p-3 text-start">{t('exp.category')}</th>
              <th className="p-3 text-start">{t('exp.paidVia')}</th>
              <th className="p-3 text-end">{t('exp.amount')}</th>
            </tr>
          </thead>
          <tbody>
            {expenses.length === 0 ? (
              <tr>
                <td className="p-3 text-neutral-500" colSpan={5}>
                  {t('exp.empty')}
                </td>
              </tr>
            ) : (
              expenses.map((row) => (
                <tr key={row.id} className="border-t border-neutral-100">
                  <td className="p-3" dir="ltr">
                    {row.spentAt.slice(0, 10)}
                  </td>
                  <td className="p-3">
                    {row.description}
                    {row.isOwnerDraw ? (
                      <span className="ms-2 rounded bg-neutral-100 px-1.5 py-0.5 text-xs text-neutral-600">
                        {t('exp.drawBadge')}
                      </span>
                    ) : null}
                  </td>
                  <td className="p-3">{t(`exp.cat.${row.category}` as Parameters<typeof t>[0])}</td>
                  <td className="p-3 text-neutral-600">{row.paidVia ?? '—'}</td>
                  <td className="p-3 text-end" dir="ltr">
                    {money(row.amountMinor)}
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
