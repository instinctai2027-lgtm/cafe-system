'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { useI18n } from '@/lib/i18n/client';
import { formatMoney } from '@/lib/ui/format';

export interface OrderRow {
  id: string;
  orderNumber: number;
  status: string;
  source: string;
  serviceType: string;
  totalMinor: number;
  subtotalMinor?: number;
  discountMinor?: number;
  taxMinor?: number;
  serviceChargeMinor?: number;
  editCount?: number;
  paidMinor: number;
  refundedMinor: number;
  customerName: string | null;
  customerPhone: string | null;
  itemCount: number;
  createdAt: string;
}

export interface OrderDetail {
  order: OrderRow;
  items: {
    name: string;
    quantity: number;
    unitPriceMinor: number;
    lineTotalMinor: number;
    status: string;
    modifiers?: { name: string; priceDeltaMinor: number }[];
  }[];
  payments: { method: string; amountMinor: number; status: string; createdAt: string; isRefund: boolean }[];
}

const STATUSES = ['DRAFT', 'SUBMITTED', 'IN_PREP', 'READY', 'SERVED', 'PAID', 'CANCELLED', 'VOID'] as const;

/**
 * The orders register, with the filters in the address bar.
 *
 * A row opens the order itself: its items, its payment rows and what came back.
 * The register is a reading of what happened, so nothing here changes an order -
 * a refund is a separate, signed act on its own screen.
 */
export function OrdersAdmin({
  branches,
  branchId,
  currency,
  rows,
  totals,
  detail,
  filters,
  canRefund,
}: {
  branches: { id: string; name: string }[];
  branchId: string;
  currency: string;
  rows: OrderRow[];
  totals: { orders: number; grossMinor: number; paidMinor: number; refundedMinor: number };
  detail: OrderDetail | null;
  filters: { from: string; to: string; status: string; q: string };
  canRefund: boolean;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [form, setForm] = useState(filters);

  function apply(next: Partial<typeof form & { branch: string }>): void {
    const params = new URLSearchParams();
    params.set('branch', next.branch ?? branchId);
    const merged = { ...form, ...next };
    if (merged.from) params.set('from', merged.from);
    if (merged.to) params.set('to', merged.to);
    if (merged.status) params.set('status', merged.status);
    if (merged.q) params.set('q', merged.q);
    router.push(`/admin/orders?${params.toString()}`);
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">{t('orders.title')}</h1>
          <p className="text-sm text-neutral-500">{t('orders.subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {branches.map((entry) => (
            <button
              key={entry.id}
              type="button"
              onClick={() => apply({ branch: entry.id })}
              className={`rounded-lg border px-3 py-1.5 text-sm ${
                entry.id === branchId ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300'
              }`}
            >
              {entry.name}
            </button>
          ))}
        </div>
      </header>

      <form
        className="flex flex-wrap items-end gap-2 rounded-xl border border-neutral-200 bg-white p-3"
        onSubmit={(event) => {
          event.preventDefault();
          apply({});
        }}
      >
        {/* Typed as a date rather than picked: a native date field shows the
            browser's month/day order, and this screen reads day first everywhere. */}
        <label className="flex flex-col gap-0.5 text-[10px] text-neutral-500">
          {t('orders.from')}
          <input
            value={form.from}
            onChange={(event) => setForm({ ...form, from: event.target.value })}
            placeholder="2026-12-26"
            dir="ltr"
            className="w-32 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
          />
        </label>
        <label className="flex flex-col gap-0.5 text-[10px] text-neutral-500">
          {t('orders.to')}
          <input
            value={form.to}
            onChange={(event) => setForm({ ...form, to: event.target.value })}
            placeholder="2026-12-27"
            dir="ltr"
            className="w-32 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
          />
        </label>
        <label className="flex flex-col gap-0.5 text-[10px] text-neutral-500">
          {t('orders.status')}
          <select
            value={form.status}
            onChange={(event) => setForm({ ...form, status: event.target.value })}
            className="rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
          >
            <option value="">{t('orders.anyStatus')}</option>
            {STATUSES.map((status) => (
              <option key={status} value={status}>
                {t(`status.${status}` as 'status.PAID')}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-0.5 text-[10px] text-neutral-500">
          {t('orders.search')}
          <input
            value={form.q}
            onChange={(event) => setForm({ ...form, q: event.target.value })}
            placeholder={t('orders.searchHint')}
            className="w-56 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
          />
        </label>
        <button type="submit" className="rounded-md bg-neutral-900 px-3 py-2 text-xs font-medium text-white">
          {t('orders.apply')}
        </button>
      </form>

      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Summary label={t('orders.count')} value={String(totals.orders)} />
        <Summary label={t('orders.gross')} value={formatMoney(totals.grossMinor, currency)} />
        <Summary label={t('orders.collected')} value={formatMoney(totals.paidMinor, currency)} />
        <Summary label={t('orders.refunded')} value={formatMoney(totals.refundedMinor, currency)} />
      </div>

      {detail ? (
        <section className="rounded-xl border border-neutral-900 bg-white p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">
              {t('orders.order')} {detail.order.orderNumber} · {t(`status.${detail.order.status}` as 'status.PAID')}
            </h2>
            <div className="flex gap-2">
              <a
                href={`/print/receipt/${detail.order.id}`}
                target="_blank"
                rel="noreferrer"
                className="rounded-md border border-neutral-300 px-2.5 py-1 text-xs"
              >
                {t('orders.reprint')}
              </a>
              <a
                href={`/cashier?order=${detail.order.id}`}
                className="rounded-md border border-neutral-300 px-2.5 py-1 text-xs"
              >
                {t('orders.edit')}
              </a>
              {canRefund && detail.order.paidMinor > detail.order.refundedMinor ? (
                <a
                  href={`/admin/refunds?branch=${branchId}`}
                  className="rounded-md border border-neutral-900 px-2.5 py-1 text-xs font-medium"
                >
                  {t('orders.refund')}
                </a>
              ) : null}
            </div>
          </div>
          <ul className="mt-2 divide-y divide-neutral-100 text-sm">
            {detail.items.map((item, index) => (
              <li key={`${item.name}-${index}`} className="flex justify-between gap-3 py-1">
                <span>
                  {item.name} <span className="text-neutral-500">×{item.quantity}</span>
                  {(item.modifiers ?? []).length > 0 ? (
                    <span className="block text-xs text-neutral-500">
                      {(item.modifiers ?? [])
                        .map((modifier) =>
                          modifier.priceDeltaMinor === 0
                            ? modifier.name
                            : `${modifier.name} +${formatMoney(modifier.priceDeltaMinor, currency)}`,
                        )
                        .join(' · ')}
                    </span>
                  ) : null}
                </span>
                <bdi>{formatMoney(item.lineTotalMinor, currency)}</bdi>
              </li>
            ))}
          </ul>
          {/* The bill broken down: without these lines a total that includes
              service and tax reads like an arithmetic mistake. */}
          <ul className="mt-2 flex flex-col gap-1 border-t border-neutral-200 pt-2 text-xs text-neutral-600">
            <li className="flex justify-between gap-3">
              <span>{t('orders.subtotal')}</span>
              <bdi>{formatMoney(detail.order.subtotalMinor ?? detail.order.totalMinor, currency)}</bdi>
            </li>
            {(detail.order.discountMinor ?? 0) > 0 ? (
              <li className="flex justify-between gap-3 text-amber-700">
                <span>{t('orders.discount')}</span>
                <bdi>− {formatMoney(detail.order.discountMinor ?? 0, currency)}</bdi>
              </li>
            ) : null}
            {(detail.order.serviceChargeMinor ?? 0) > 0 ? (
              <li className="flex justify-between gap-3">
                <span>{t('orders.service')}</span>
                <bdi>{formatMoney(detail.order.serviceChargeMinor ?? 0, currency)}</bdi>
              </li>
            ) : null}
            {(detail.order.taxMinor ?? 0) > 0 ? (
              <li className="flex justify-between gap-3">
                <span>{t('orders.tax')}</span>
                <bdi>{formatMoney(detail.order.taxMinor ?? 0, currency)}</bdi>
              </li>
            ) : null}
            <li className="flex justify-between gap-3 text-sm font-semibold text-neutral-900">
              <span>{t('orders.total')}</span>
              <bdi>{formatMoney(detail.order.totalMinor, currency)}</bdi>
            </li>
            <li className="flex justify-between gap-3">
              <span>{t('orders.paidLabel')}</span>
              <bdi>{formatMoney(detail.order.paidMinor - detail.order.refundedMinor, currency)}</bdi>
            </li>
            {detail.order.totalMinor - (detail.order.paidMinor - detail.order.refundedMinor) !== 0 ? (
              <li className="flex justify-between gap-3 font-medium text-red-700">
                <span>{t('orders.due')}</span>
                <bdi>
                  {formatMoney(detail.order.totalMinor - (detail.order.paidMinor - detail.order.refundedMinor), currency)}
                </bdi>
              </li>
            ) : null}
          </ul>
          <ul className="mt-2 divide-y divide-neutral-100 text-xs text-neutral-600">
            {detail.payments.map((payment, index) => (
              <li key={`${payment.createdAt}-${index}`} className="flex justify-between gap-3 py-1">
                <span>
                  {payment.isRefund ? t('orders.refundRow') : t(`payment.${payment.method}` as 'payment.CASH')} ·{' '}
                  <bdi>
                    {new Date(payment.createdAt).toLocaleString('en-GB', {
                      day: '2-digit',
                      month: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </bdi>
                </span>
                <bdi className={payment.isRefund ? 'text-red-700' : ''}>
                  {payment.isRefund ? '− ' : ''}
                  {formatMoney(payment.amountMinor, currency)}
                </bdi>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-neutral-50 text-xs text-neutral-500">
            <tr>
              <th className="px-3 py-2 text-start">{t('orders.order')}</th>
              <th className="px-3 py-2 text-start">{t('orders.when')}</th>
              <th className="px-3 py-2 text-start">{t('orders.customer')}</th>
              <th className="px-3 py-2 text-start">{t('orders.status')}</th>
              <th className="px-3 py-2 text-start">{t('orders.total')}</th>
              <th className="px-3 py-2 text-start">{t('orders.paid')}</th>
              <th className="px-3 py-2 text-start">{t('orders.refunded')}</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-3 py-6 text-center text-neutral-500">
                  {t('orders.none')}
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.id} className="border-t border-neutral-100">
                  <td className="px-3 py-2 font-medium">{row.orderNumber}</td>
                  <td className="px-3 py-2 text-neutral-600">
                    <bdi>
                      {new Date(row.createdAt).toLocaleString('en-GB', {
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </bdi>
                  </td>
                  <td className="px-3 py-2 text-neutral-600">
                    {row.customerName ?? '—'}
                    {row.customerPhone ? (
                      <bdi className="block text-xs text-neutral-400">{row.customerPhone}</bdi>
                    ) : null}
                  </td>
                  <td className="px-3 py-2">{t(`status.${row.status}` as 'status.PAID')}</td>
                  <td className="px-3 py-2">
                    <bdi>{formatMoney(row.totalMinor, currency)}</bdi>
                  </td>
                  <td className="px-3 py-2">
                    <bdi>{formatMoney(row.paidMinor, currency)}</bdi>
                  </td>
                  <td className="px-3 py-2">
                    <bdi className={row.refundedMinor > 0 ? 'text-red-700' : ''}>
                      {formatMoney(row.refundedMinor, currency)}
                    </bdi>
                  </td>
                  <td className="px-3 py-2 text-end">
                    <a
                      href={`/admin/orders?branch=${branchId}&order=${row.id}`}
                      className="rounded-md border border-neutral-300 px-2 py-0.5 text-xs"
                    >
                      {t('orders.open')}
                    </a>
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

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-3">
      <p className="text-xs text-neutral-500">{label}</p>
      <p className="mt-1 text-lg font-semibold">
        <bdi>{value}</bdi>
      </p>
    </div>
  );
}
