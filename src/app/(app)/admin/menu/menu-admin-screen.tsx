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
  const [item, setItem] = useState({ sectionId: '', name: '', nameAr: '', price: '', station: 'NONE' });
  const [editingSection, setEditingSection] = useState<{ id: string; name: string; nameAr: string } | null>(null);
  /**
   * What the section list shows is what gets sent.
   *
   * The form used to keep its own first-section id from the moment it mounted. A
   * section added a minute later - or a list that arrived after the form did -
   * left that id empty while the select still displayed the first option, so the
   * button stayed disabled and said nothing about why. The first section is now
   * the answer whenever nothing else is chosen.
   */
  const selectedSectionId = item.sectionId || sections[0]?.id || '';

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

  async function removeItem(productId: string, name: string) {
    if (!window.confirm(t('menu.confirmDeleteItem', { name }))) return;
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await apiFetch<{ deleted: boolean; hidden: boolean }>(`/api/menu/products/${productId}`, {
          method: 'DELETE',
        });
        setMessage(result.hidden ? t('menu.itemHidden') : t('menu.itemDeleted'));
        router.refresh();
      } catch (caught) {
        setMessage(errorMessage(caught, t, 'menu.saveFailed'));
      }
    });
  }

  async function saveSection() {
    if (!editingSection) return;
    setMessage(null);
    const section = editingSection;
    startTransition(async () => {
      try {
        await apiFetch(`/api/menu/categories/${section.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            name: section.name.trim(),
            nameAr: section.nameAr.trim() || null,
          }),
        });
        setEditingSection(null);
        setMessage(t('menu.sectionSaved'));
        router.refresh();
      } catch (caught) {
        setMessage(errorMessage(caught, t, 'menu.saveFailed'));
      }
    });
  }

  async function removeSection(sectionId: string, name: string) {
    if (!window.confirm(t('menu.confirmDeleteSection', { name }))) return;
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await apiFetch<{ deleted: boolean; hidden: boolean }>(`/api/menu/categories/${sectionId}`, {
          method: 'DELETE',
        });
        setMessage(result.deleted ? t('menu.sectionDeleted') : t('menu.sectionHidden'));
        router.refresh();
      } catch (caught) {
        setMessage(errorMessage(caught, t, 'menu.sectionNotEmpty'));
      }
    });
  }

  async function moveSection(index: number, direction: -1 | 1) {
    const current = sections[index];
    const neighbour = sections[index + direction];
    if (!current || !neighbour) return;
    setMessage(null);
    startTransition(async () => {
      try {
        await apiFetch(`/api/menu/categories/${current.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ sortOrder: index + direction }),
        });
        await apiFetch(`/api/menu/categories/${neighbour.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ sortOrder: index }),
        });
        router.refresh();
      } catch (caught) {
        setMessage(errorMessage(caught, t, 'menu.saveFailed'));
      }
    });
  }

  function addItem() {
    setMessage(null);
    if (!selectedSectionId) {
      setMessage(t('menu.needSection'));
      return;
    }
    if (item.name.trim().length < 2) {
      setMessage(t('menu.needName'));
      return;
    }
    const price = Number(item.price);
    if (item.price.trim() === '' || !Number.isFinite(price) || price < 0) {
      setMessage(t('menu.needPrice'));
      return;
    }
    startTransition(async () => {
      try {
        await apiFetch('/api/menu/products', {
          method: 'POST',
          body: JSON.stringify({
            categoryId: selectedSectionId,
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
            value={selectedSectionId}
            onChange={(event) => setItem({ ...item, sectionId: event.target.value })}
          >
            {sections.map((section, index) => (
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
          disabled={pending}
          className="rounded-md border border-neutral-900 bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {t('menu.addItem')}
        </button>
      </form>

      <section className="rounded-xl border border-neutral-200 bg-white">
        <ul className="divide-y divide-neutral-100">
          {sections.map((section, index) => (
            <li key={section.id} className="px-3 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                {editingSection?.id === section.id ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      className="w-32 rounded-md border border-neutral-300 px-2 py-1 text-sm"
                      value={editingSection.name}
                      onChange={(event) => setEditingSection({ ...editingSection, name: event.target.value })}
                      placeholder={t('menu.sectionName')}
                    />
                    <input
                      className="w-32 rounded-md border border-neutral-300 px-2 py-1 text-sm"
                      value={editingSection.nameAr}
                      onChange={(event) => setEditingSection({ ...editingSection, nameAr: event.target.value })}
                      placeholder={t('menu.sectionNameAr')}
                    />
                    <button type="button" onClick={saveSection} disabled={pending} className="rounded-md bg-neutral-900 px-2 py-1 text-xs font-medium text-white disabled:opacity-50">
                      {t('common.save')}
                    </button>
                    <button type="button" onClick={() => setEditingSection(null)} className="rounded-md border border-neutral-300 px-2 py-1 text-xs">
                      {t('common.cancel')}
                    </button>
                  </div>
                ) : (
                  <p className="text-sm font-semibold">{section.nameAr || section.name}</p>
                )}
                <div className="flex items-center gap-1 text-xs text-neutral-500">
                  <span className="me-1 text-neutral-400">{section.products.length}</span>
                  <button type="button" onClick={() => moveSection(index, -1)} disabled={index === 0 || pending} className="rounded border border-neutral-200 px-1.5 py-0.5 disabled:opacity-40" title={t('menu.moveUp')}>↑</button>
                  <button type="button" onClick={() => moveSection(index, 1)} disabled={index === sections.length - 1 || pending} className="rounded border border-neutral-200 px-1.5 py-0.5 disabled:opacity-40" title={t('menu.moveDown')}>↓</button>
                  <button type="button" onClick={() => setEditingSection({ id: section.id, name: section.name, nameAr: section.nameAr ?? '' })} className="rounded border border-neutral-200 px-1.5 py-0.5">{t('common.edit')}</button>
                  <button type="button" onClick={() => removeSection(section.id, section.nameAr || section.name)} className="rounded border border-red-200 px-1.5 py-0.5 text-red-600">{t('common.delete')}</button>
                </div>
              </div>
              <ul className="mt-1 flex flex-wrap gap-1.5">
                {section.products.map((product) => (
                  <li
                    key={product.id}
                    className="flex items-center gap-1 rounded-lg border border-neutral-200 bg-neutral-50 px-2 py-1 text-xs"
                  >
                    <span>
                      {product.nameAr || product.name} · <bdi>{formatMoney(product.priceMinor, currency)}</bdi>
                    </span>
                    <button
                      type="button"
                      onClick={() => removeItem(product.id, product.nameAr || product.name)}
                      disabled={pending}
                      className="rounded px-1 text-red-500 hover:bg-red-50 disabled:opacity-40"
                      title={t('common.delete')}
                    >
                      ×
                    </button>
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
