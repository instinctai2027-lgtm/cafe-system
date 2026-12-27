'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

import { apiFetch } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';
import { errorMessage } from '@/lib/ui/error-message';
import { formatMoney } from '@/lib/ui/format';

export interface MenuSection {
  id: string;
  name: string;
  nameAr: string | null;
  isActive: boolean;
  products: { id: string; name: string; nameAr: string | null; priceMinor: number; station: string; isActive: boolean }[];
}

/**
 * Building the menu.
 *
 * The owner or a manager writes the sections and the items here; the till, the
 * customer screens and the printed codes all read the same rows. Prices are typed
 * in pounds and sent as piastres, because every amount in the system is an
 * integer of the smallest unit.
 */
export function MenuAdmin({ sections, currency }: { sections: MenuSection[]; currency: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [sectionForm, setSectionForm] = useState({ name: '', nameAr: '' });
  const [item, setItem] = useState({ sectionId: sections[0]?.id ?? '', name: '', nameAr: '', price: '', station: 'NONE' });

  function addSection() {
    setMessage(null);
    startTransition(async () => {
      try {
        await apiFetch('/api/menu/categories', {
          method: 'POST',
          body: JSON.stringify({
            name: sectionForm.name.trim(),
            nameAr: sectionForm.nameAr.trim() || null,
          }),
        });
        setSectionForm({ name: '', nameAr: '' });
        setMessage(t('menu.sectionAdded'));
        router.refresh();
      } catch (caught) {
        setMessage(errorMessage(caught, t, 'menu.saveFailed'));
      }
    });
  }

  function addItem() {
    setMessage(null);
    startTransition(async () => {
      try {
        await apiFetch('/api/menu/products', {
          method: 'POST',
          body: JSON.stringify({
            categoryId: item.sectionId,
            name: item.name.trim(),
            nameAr: item.nameAr.trim() || null,
            basePriceMinor: Math.round(Number(item.price) * 100),
            station: item.station,
          }),
        });
        setItem({ ...item, name: '', nameAr: '', price: '' });
        setMessage(t('menu.itemAdded'));
        router.refresh();
      } catch (caught) {
        setMessage(errorMessage(caught, t, 'menu.saveFailed'));
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {message ? <p className="rounded-lg bg-neutral-100 px-3 py-2 text-sm text-neutral-700">{message}</p> : null}

      <form
        className="flex flex-wrap items-end gap-2 rounded-xl border border-neutral-200 bg-white p-3"
        onSubmit={(event) => {
          event.preventDefault();
          addSection();
        }}
      >
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-neutral-500">{t('menu.sectionName')}</span>
          <input
            className="w-44 rounded-md border border-neutral-300 px-2 py-2 text-sm"
            value={sectionForm.name}
            onChange={(event) => setSectionForm({ ...sectionForm, name: event.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-neutral-500">{t('menu.sectionNameAr')}</span>
          <input
            className="w-44 rounded-md border border-neutral-300 px-2 py-2 text-sm"
            value={sectionForm.nameAr}
            onChange={(event) => setSectionForm({ ...sectionForm, nameAr: event.target.value })}
          />
        </label>
        <button
          type="submit"
          disabled={pending || sectionForm.name.trim().length < 2}
          className="rounded-md border border-neutral-900 bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {t('menu.addSection')}
        </button>
      </form>

      <form
        className="flex flex-wrap items-end gap-2 rounded-xl border border-neutral-200 bg-white p-3"
        onSubmit={(event) => {
          event.preventDefault();
          addItem();
        }}
      >
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-neutral-500">{t('menu.section')}</span>
          <select
            className="w-40 rounded-md border border-neutral-300 px-2 py-2 text-sm"
            value={item.sectionId}
            onChange={(event) => setItem({ ...item, sectionId: event.target.value })}
          >
            {sections.map((section) => (
              <option key={section.id} value={section.id}>
                {section.nameAr || section.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-neutral-500">{t('menu.itemName')}</span>
          <input
            className="w-40 rounded-md border border-neutral-300 px-2 py-2 text-sm"
            value={item.name}
            onChange={(event) => setItem({ ...item, name: event.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-neutral-500">{t('menu.itemNameAr')}</span>
          <input
            className="w-40 rounded-md border border-neutral-300 px-2 py-2 text-sm"
            value={item.nameAr}
            onChange={(event) => setItem({ ...item, nameAr: event.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-neutral-500">{t('menu.price')}</span>
          <input
            className="w-24 rounded-md border border-neutral-300 px-2 py-2 text-sm"
            inputMode="decimal"
            value={item.price}
            onChange={(event) => setItem({ ...item, price: event.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-neutral-500">{t('menu.station')}</span>
          <select
            className="w-28 rounded-md border border-neutral-300 px-2 py-2 text-sm"
            value={item.station}
            onChange={(event) => setItem({ ...item, station: event.target.value })}
          >
            <option value="NONE">{t('menu.stationNone')}</option>
            <option value="BAR">{t('menu.stationBar')}</option>
            <option value="KITCHEN">{t('menu.stationKitchen')}</option>
          </select>
        </label>
        <button
          type="submit"
          disabled={pending || !item.sectionId || item.name.trim().length < 2 || item.price === ''}
          className="rounded-md border border-neutral-900 bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {t('menu.addItem')}
        </button>
      </form>

      <section className="rounded-xl border border-neutral-200 bg-white">
        <ul className="divide-y divide-neutral-100">
          {sections.map((section) => (
            <li key={section.id} className="px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold">{section.nameAr || section.name}</p>
                <span className="text-xs text-neutral-400">{section.products.length}</span>
              </div>
              <ul className="mt-1 flex flex-wrap gap-1.5">
                {section.products.map((product) => (
                  <li
                    key={product.id}
                    className="rounded-lg border border-neutral-200 bg-neutral-50 px-2 py-1 text-xs"
                  >
                    {product.nameAr || product.name} · <bdi>{formatMoney(product.priceMinor, currency)}</bdi>
                  </li>
                ))}
                {section.products.length === 0 ? (
                  <li className="text-xs text-neutral-400">{t('menu.noItems')}</li>
                ) : null}
              </ul>
            </li>
          ))}
          {sections.length === 0 ? <li className="px-3 py-3 text-sm text-neutral-500">{t('menu.noSections')}</li> : null}
        </ul>
      </section>
    </div>
  );
}
