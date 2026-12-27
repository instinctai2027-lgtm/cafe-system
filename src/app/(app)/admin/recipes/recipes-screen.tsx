'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { apiFetch } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';
import { errorMessage } from '@/lib/ui/error-message';

interface Line {
  id: string;
  inventoryItemId: string;
  itemName: string;
  unit: string;
  quantityMilli: number;
}

interface Product {
  productId: string;
  name: string;
  nameAr: string | null;
  basePriceMinor: number;
  isActive: boolean;
  lines: Line[];
}

/**
 * One row per menu item, with the ingredients it uses and the amount of each.
 *
 * An item with no recipe is called out, because that is the item whose sales do not
 * move the stock - the quiet error this screen exists to catch.
 */
export function RecipesScreen({
  branches,
  branchId,
  products,
  items,
  withRecipes,
  total,
}: {
  branches: { id: string; name: string }[];
  branchId: string;
  products: Product[];
  items: { id: string; name: string; unit: string }[];
  withRecipes: number;
  total: number;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [itemId, setItemId] = useState('');
  const [quantity, setQuantity] = useState('');

  async function addLine(productId: string) {
    setBusy(true);
    setError(null);
    try {
      const quantityMilli = Math.round(Number(quantity.replace(',', '.')) * 1000);
      if (!Number.isFinite(quantityMilli) || quantityMilli <= 0) throw new Error(t('recipe.quantityError'));
      await apiFetch('/api/recipes', {
        method: 'POST',
        body: JSON.stringify({ branchId, productId, inventoryItemId: itemId || items[0]?.id, quantityMilli }),
      });
      setQuantity('');
      router.refresh();
    } catch (caught) {
      setError(errorMessage(caught, t, 'recipe.failed'));
    } finally {
      setBusy(false);
    }
  }

  async function removeLine(recipeId: string) {
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/api/recipes', { method: 'DELETE', body: JSON.stringify({ branchId, recipeId }) });
      router.refresh();
    } catch (caught) {
      setError(errorMessage(caught, t, 'recipe.failed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('recipe.title')}</h1>
          <p className="text-sm text-neutral-500">{t('recipe.subtitle')}</p>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <span className="rounded-full bg-neutral-100 px-3 py-1 text-xs">
            {withRecipes} / {total} {t('recipe.covered')}
          </span>
          {branches.length > 1 ? (
            <select
              className="rounded-md border border-neutral-300 px-3 py-2"
              value={branchId}
              onChange={(event) => router.push(`/admin/recipes?branch=${event.target.value}`)}
            >
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </select>
          ) : null}
        </div>
      </div>

      {error ? <p className="text-sm text-red-600">{error}</p> : null}

      <div className="divide-y divide-neutral-100 rounded-lg border border-neutral-200">
        {products.map((product) => {
          const open = openId === product.productId;
          return (
            <div key={product.productId} className="p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  className="text-start text-sm font-medium"
                  onClick={() => {
                    setOpenId(open ? null : product.productId);
                    setItemId(items[0]?.id ?? '');
                  }}
                >
                  {product.name}
                  {product.nameAr ? <span className="ms-2 text-xs text-neutral-500">{product.nameAr}</span> : null}
                </button>
                <span className={`text-xs ${product.lines.length ? 'text-neutral-500' : 'text-amber-600'}`}>
                  {product.lines.length
                    ? `${product.lines.length} ${t('recipe.ingredients')}`
                    : t('recipe.none')}
                </span>
              </div>

              {open ? (
                <div className="mt-3 space-y-2 rounded-md bg-neutral-50 p-3">
                  {product.lines.length ? (
                    <ul className="space-y-1 text-sm">
                      {product.lines.map((line) => (
                        <li key={line.id} className="flex items-center justify-between gap-2">
                          <span>
                            {line.itemName}{' '}
                            <span className="text-xs text-neutral-500" dir="ltr">
                              {(line.quantityMilli / 1000).toFixed(3)} {line.unit}
                            </span>
                          </span>
                          <button
                            type="button"
                            className="text-xs text-red-600 underline underline-offset-2"
                            disabled={busy}
                            onClick={() => removeLine(line.id)}
                          >
                            {t('recipe.remove')}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-neutral-500">{t('recipe.noneHint')}</p>
                  )}

                  <div className="flex flex-wrap items-end gap-2">
                    <select
                      className="rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                      value={itemId}
                      onChange={(event) => setItemId(event.target.value)}
                    >
                      {items.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} ({item.unit})
                        </option>
                      ))}
                    </select>
                    <input
                      className="w-24 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                      inputMode="decimal"
                      placeholder="0.000"
                      value={quantity}
                      onChange={(event) => setQuantity(event.target.value)}
                      dir="ltr"
                    />
                    <button
                      type="button"
                      className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm text-white disabled:opacity-40"
                      disabled={busy || !items.length}
                      onClick={() => addLine(product.productId)}
                    >
                      {t('recipe.add')}
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
