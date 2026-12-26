'use client';

import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useState } from 'react';
import { apiFetch } from '@/lib/ui/api';
import { errorMessage } from '@/lib/ui/error-message';

import { useI18n } from '@/lib/i18n/client';
import { formatMoney, formatQuantity, formatTime } from '@/lib/ui/format';

interface ProductRow {
  id: string;
  name: string;
  category: string;
  priceMinor: number;
  is86: boolean;
  isAvailable: boolean;
}

interface InventoryRowView {
  id: string;
  name: string;
  unit: string;
  quantityMilli: number;
  lowStockThresholdMilli: number;
  isLow: boolean;
}

interface AuditRowView {
  id: string;
  action: string;
  entityType: string;
  createdAt: string;
}

interface AdminScreenProps {
  branches: { id: string; name: string }[];
  branchId: string;
  currency: string;
  products: ProductRow[];
  inventory: InventoryRowView[];
  audit: AuditRowView[];
}

export function AdminScreen({ branches, branchId, currency, products, inventory, audit }: AdminScreenProps) {
  const router = useRouter();
  const { t } = useI18n();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [priceDraft, setPriceDraft] = useState<Record<string, string>>({});
  const [adjustDraft, setAdjustDraft] = useState<Record<string, string>>({});

  async function run(key: string, action: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await action();
      router.refresh();
    } catch (caught) {
      setError(errorMessage(caught, t, 'admin.saveFailed'));
    } finally {
      setBusy(null);
    }
  }

  function toggle86(product: ProductRow) {
    void run(product.id, () =>
      apiFetch(`/api/menu/products/${product.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ branchId, is86: !product.is86 }),
      }),
    );
  }

  function savePrice(product: ProductRow) {
    const raw = priceDraft[product.id];
    if (raw === undefined) return;
    const minor = Math.round(Number.parseFloat(raw) * 100);
    if (!Number.isFinite(minor) || minor < 0) {
      setError(t('admin.enterPrice'));
      return;
    }
    void run(`price-${product.id}`, () =>
      apiFetch(`/api/menu/products/${product.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ branchId, priceMinor: minor }),
      }),
    );
  }

  function adjust(item: InventoryRowView, sign: 1 | -1) {
    const raw = adjustDraft[item.id];
    const units = Number.parseFloat(raw ?? '');
    if (!Number.isFinite(units) || units <= 0) {
      setError(t('admin.enterQuantity'));
      return;
    }
    const deltaMilli = Math.round(units * 1000) * sign;
    void run(`inv-${item.id}`, () =>
      apiFetch(`/api/inventory/${item.id}/adjust`, {
        method: 'POST',
        body: JSON.stringify({ branchId, deltaMilli }),
      }),
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('admin.title')}</h1>
          <p className="text-sm text-neutral-500">{t('admin.subtitle')}</p>
          <div className="mt-1 flex gap-3">
            <Link href="/admin/menu" className="inline-block text-xs font-medium text-neutral-600 underline">
              {t('menu.title')}
            </Link>
            <Link href="/admin/people" className="inline-block text-xs font-medium text-neutral-600 underline">
              {t('users.title')}
            </Link>
            <Link href="/admin/branches" className="inline-block text-xs font-medium text-neutral-600 underline">
              {t('branches.title')}
            </Link>
            <Link href="/admin/audit" className="inline-block text-xs font-medium text-neutral-600 underline">
              {t('audit.title')}
            </Link>
            <Link href="/admin/screens" className="inline-block text-xs font-medium text-neutral-600 underline">
              {t('screens.title')}
            </Link>
          </div>
        </div>
        {branches.length > 1 ? (
          <div className="flex gap-1">
            {branches.map((branch) => (
              <Link
                key={branch.id}
                href={`/admin?branch=${branch.id}`}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium ${
                  branch.id === branchId ? 'bg-neutral-900 text-white' : 'bg-white ring-1 ring-neutral-200'
                }`}
              >
                {branch.name}
              </Link>
            ))}
          </div>
        ) : null}
      </div>

      {error ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

      <section className="rounded-xl border border-neutral-200 bg-white">
        <header className="border-b border-neutral-100 px-3 py-2 text-sm font-semibold">{t('admin.menu')}</header>
        <ul className="divide-y divide-neutral-100">
          {products.map((product) => (
            <li key={product.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
              <div className="min-w-40 flex-1">
                <p className="text-sm font-medium">{product.name}</p>
                <p className="text-xs text-neutral-500">
                  {product.category} · {product.is86 ? t('admin.soldOut') : product.isAvailable ? t('admin.available') : t('admin.unavailable')}
                </p>
              </div>
              <span className="text-sm font-medium">{formatMoney(product.priceMinor, currency)}</span>
              <input
                value={priceDraft[product.id] ?? ''}
                onChange={(event) => setPriceDraft((current) => ({ ...current, [product.id]: event.target.value }))}
                placeholder={t('admin.newPrice')}
                inputMode="decimal"
                className="w-24 rounded border border-neutral-300 px-2 py-1 text-sm"
              />
              <button
                type="button"
                disabled={busy === `price-${product.id}`}
                onClick={() => savePrice(product)}
                className="rounded border border-neutral-300 px-2 py-1 text-xs font-medium"
              >
                {t('admin.savePrice')}
              </button>
              <button
                type="button"
                disabled={busy === product.id}
                onClick={() => toggle86(product)}
                className={`rounded px-2 py-1 text-xs font-medium ${
                  product.is86 ? 'bg-emerald-600 text-white' : 'bg-neutral-900 text-white'
                }`}
              >
                {product.is86 ? t('admin.bringBack') : t('admin.eightSix')}
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-xl border border-neutral-200 bg-white">
        <header className="border-b border-neutral-100 px-3 py-2 text-sm font-semibold">{t('admin.stock')}</header>
        <ul className="divide-y divide-neutral-100">
          {inventory.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
              <div className="min-w-40 flex-1">
                <p className="text-sm font-medium">{item.name}</p>
                <p className={`text-xs ${item.isLow ? 'text-amber-700' : 'text-neutral-500'}`}>
                  {t('admin.onHand', { amount: formatQuantity(item.quantityMilli, item.unit) })}
                  {item.isLow ? ` · ${t('admin.lowStock')}` : ''}
                </p>
              </div>
              <input
                value={adjustDraft[item.id] ?? ''}
                onChange={(event) => setAdjustDraft((current) => ({ ...current, [item.id]: event.target.value }))}
                placeholder={t('admin.quantity')}
                inputMode="decimal"
                className="w-20 rounded border border-neutral-300 px-2 py-1 text-sm"
              />
              <button
                type="button"
                disabled={busy === `inv-${item.id}`}
                onClick={() => adjust(item, 1)}
                className="rounded bg-neutral-900 px-2 py-1 text-xs font-medium text-white"
              >
                + {t('admin.restock')}
              </button>
              <button
                type="button"
                disabled={busy === `inv-${item.id}`}
                onClick={() => adjust(item, -1)}
                className="rounded border border-neutral-300 px-2 py-1 text-xs font-medium"
              >
                − {t('admin.wastage')}
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-xl border border-neutral-200 bg-white">
        <header className="border-b border-neutral-100 px-3 py-2 text-sm font-semibold">{t('admin.audit')}</header>
        <ul className="divide-y divide-neutral-100 text-sm">
          {audit.length === 0 ? <li className="px-3 py-6 text-center text-neutral-400">{t('admin.noAudit')}</li> : null}
          {audit.map((entry) => (
            <li key={entry.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="font-mono text-xs">{entry.action}</span>
              <span className="text-xs text-neutral-500">
                {entry.entityType} · {formatTime(entry.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
