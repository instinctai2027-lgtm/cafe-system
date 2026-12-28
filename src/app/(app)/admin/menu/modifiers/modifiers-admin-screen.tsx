'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

import { apiFetch } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';
import { errorMessage } from '@/lib/ui/error-message';
import { formatMoney } from '@/lib/ui/format';

export interface ModifierView {
  id: string;
  groupId?: string;
  name: string;
  nameAr: string | null;
  priceDeltaMinor: number;
  isDefault: boolean;
  isActive: boolean;
  sortOrder: number;
  inventoryItemId?: string | null;
  inventoryItemName?: string | null;
  inventoryQuantityMilli?: number | null;
}

export interface GroupView {
  id: string;
  name: string;
  nameAr: string | null;
  isRequired: boolean;
  minSelect: number;
  maxSelect: number;
  isActive: boolean;
  sortOrder: number;
  modifiers: ModifierView[];
  productIds: string[];
}

interface GroupForm {
  name: string;
  nameAr: string;
  isRequired: boolean;
  minSelect: string;
  maxSelect: string;
}

interface OptionForm {
  groupId: string;
  name: string;
  nameAr: string;
  price: string;
  isDefault: boolean;
}

const emptyGroup: GroupForm = { name: '', nameAr: '', isRequired: false, minSelect: '0', maxSelect: '1' };

/**
 * The choices an item offers, and what each one costs.
 *
 * A group is a question ("Size", "Sugar"), an option is an answer with a price
 * difference - ten pounds for extra sugar, minus five for no milk, nothing for
 * regular. The price difference is typed in pounds and sent in piastres, the way
 * every amount in this system is.
 *
 * A group an item still offers cannot be deleted: the item would be left asking a
 * question with no answers. The screen says how many items hold it instead.
 */
export function ModifiersAdmin({ groups }: { groups: GroupView[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [groupForm, setGroupForm] = useState<GroupForm>(emptyGroup);
  const [editingGroup, setEditingGroup] = useState<(GroupForm & { id: string }) | null>(null);
  const [optionForm, setOptionForm] = useState<OptionForm | null>(null);
  const [editingOption, setEditingOption] = useState<(OptionForm & { id: string }) | null>(null);

  const run = (work: () => Promise<void>) => {
    setMessage(null);
    startTransition(async () => {
      try {
        await work();
      } catch (caught) {
        setMessage(errorMessage(caught, t, 'modifiers.saveFailed'));
      }
    });
  };

  const createGroup = () =>
    run(async () => {
      if (groupForm.name.trim().length < 2) {
        setMessage(t('modifiers.needName'));
        return;
      }
      await apiFetch('/api/menu/modifier-groups', {
        method: 'POST',
        body: JSON.stringify({
          name: groupForm.name.trim(),
          nameAr: groupForm.nameAr.trim() || null,
          isRequired: groupForm.isRequired,
          minSelect: Math.max(0, Math.round(Number(groupForm.minSelect) || 0)),
          maxSelect: Math.max(1, Math.round(Number(groupForm.maxSelect) || 1)),
        }),
      });
      setGroupForm(emptyGroup);
      setMessage(t('modifiers.groupSaved'));
      router.refresh();
    });

  const saveGroup = () => {
    if (!editingGroup) return;
    const group = editingGroup;
    run(async () => {
      await apiFetch(`/api/menu/modifier-groups/${group.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: group.name.trim(),
          nameAr: group.nameAr.trim() || null,
          isRequired: group.isRequired,
          minSelect: Math.max(0, Math.round(Number(group.minSelect) || 0)),
          maxSelect: Math.max(1, Math.round(Number(group.maxSelect) || 1)),
        }),
      });
      setEditingGroup(null);
      setMessage(t('modifiers.groupSaved'));
      router.refresh();
    });
  };

  const toggleGroup = (group: GroupView) =>
    run(async () => {
      await apiFetch(`/api/menu/modifier-groups/${group.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !group.isActive }),
      });
      setMessage(t('modifiers.groupSaved'));
      router.refresh();
    });

  const removeGroup = (group: GroupView) => {
    if (!window.confirm(t('modifiers.confirmDeleteGroup', { name: group.nameAr || group.name }))) return;
    run(async () => {
      await apiFetch(`/api/menu/modifier-groups/${group.id}`, { method: 'DELETE' });
      setMessage(t('modifiers.groupDeleted'));
      router.refresh();
    });
  };

  const addOption = () => {
    if (!optionForm) return;
    const form = optionForm;
    run(async () => {
      if (form.name.trim().length === 0) {
        setMessage(t('modifiers.needOption'));
        return;
      }
      await apiFetch(`/api/menu/modifier-groups/${form.groupId}/modifiers`, {
        method: 'POST',
        body: JSON.stringify({
          name: form.name.trim(),
          nameAr: form.nameAr.trim() || null,
          priceDeltaMinor: Math.round((Number(form.price) || 0) * 100),
          isDefault: form.isDefault,
        }),
      });
      setOptionForm(null);
      setMessage(t('modifiers.optionSaved'));
      router.refresh();
    });
  };

  const saveOption = () => {
    if (!editingOption) return;
    const option = editingOption;
    run(async () => {
      await apiFetch(`/api/menu/modifiers/${option.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: option.name.trim(),
          nameAr: option.nameAr.trim() || null,
          priceDeltaMinor: Math.round((Number(option.price) || 0) * 100),
          isDefault: option.isDefault,
        }),
      });
      setEditingOption(null);
      setMessage(t('modifiers.optionSaved'));
      router.refresh();
    });
  };

  const removeOption = (option: ModifierView) => {
    if (!window.confirm(t('modifiers.confirmDeleteOption', { name: option.nameAr || option.name }))) return;
    run(async () => {
      await apiFetch(`/api/menu/modifiers/${option.id}`, { method: 'DELETE' });
      setMessage(t('modifiers.optionDeleted'));
      router.refresh();
    });
  };

  const price = (minor: number) => (minor === 0 ? t('modifiers.free') : formatMoney(minor));

  return (
    <div className="flex flex-col gap-3">
      {message ? <p className="rounded-lg bg-neutral-100 px-3 py-2 text-sm text-neutral-700">{message}</p> : null}

      <form
        className="flex flex-wrap items-end gap-2 rounded-xl border border-neutral-200 bg-white p-3"
        onSubmit={(event) => {
          event.preventDefault();
          createGroup();
        }}
      >
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-neutral-500">{t('modifiers.groupName')}</span>
          <input
            className="w-40 rounded-md border border-neutral-300 px-2 py-2 text-sm"
            value={groupForm.name}
            onChange={(event) => setGroupForm({ ...groupForm, name: event.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-neutral-500">{t('modifiers.groupNameAr')}</span>
          <input
            className="w-40 rounded-md border border-neutral-300 px-2 py-2 text-sm"
            value={groupForm.nameAr}
            onChange={(event) => setGroupForm({ ...groupForm, nameAr: event.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-neutral-500">{t('modifiers.min')}</span>
          <input
            className="w-16 rounded-md border border-neutral-300 px-2 py-2 text-sm"
            inputMode="numeric"
            value={groupForm.minSelect}
            onChange={(event) => setGroupForm({ ...groupForm, minSelect: event.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs">
          <span className="text-neutral-500">{t('modifiers.max')}</span>
          <input
            className="w-16 rounded-md border border-neutral-300 px-2 py-2 text-sm"
            inputMode="numeric"
            value={groupForm.maxSelect}
            onChange={(event) => setGroupForm({ ...groupForm, maxSelect: event.target.value })}
          />
        </label>
        <label className="flex items-center gap-1.5 pb-2 text-xs">
          <input
            type="checkbox"
            checked={groupForm.isRequired}
            onChange={(event) => setGroupForm({ ...groupForm, isRequired: event.target.checked })}
          />
          <span>{t('modifiers.required')}</span>
        </label>
        <button
          type="submit"
          disabled={pending || groupForm.name.trim().length < 2}
          className="rounded-md border border-neutral-900 bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {t('modifiers.addGroup')}
        </button>
      </form>

      {groups.length === 0 ? (
        <p className="text-sm text-neutral-500">{t('modifiers.none')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {groups.map((group) => (
            <li key={group.id} className="flex flex-col gap-2 rounded-xl border border-neutral-200 bg-white p-3">
              {editingGroup?.id === group.id ? (
                <div className="flex flex-wrap items-end gap-2">
                  <label className="flex flex-col gap-1 text-xs">
                    <span className="text-neutral-500">{t('modifiers.groupName')}</span>
                    <input
                      className="w-36 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                      value={editingGroup.name}
                      onChange={(event) => setEditingGroup({ ...editingGroup, name: event.target.value })}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs">
                    <span className="text-neutral-500">{t('modifiers.groupNameAr')}</span>
                    <input
                      className="w-36 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                      value={editingGroup.nameAr}
                      onChange={(event) => setEditingGroup({ ...editingGroup, nameAr: event.target.value })}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs">
                    <span className="text-neutral-500">{t('modifiers.min')}</span>
                    <input
                      className="w-14 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                      inputMode="numeric"
                      value={editingGroup.minSelect}
                      onChange={(event) => setEditingGroup({ ...editingGroup, minSelect: event.target.value })}
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs">
                    <span className="text-neutral-500">{t('modifiers.max')}</span>
                    <input
                      className="w-14 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
                      inputMode="numeric"
                      value={editingGroup.maxSelect}
                      onChange={(event) => setEditingGroup({ ...editingGroup, maxSelect: event.target.value })}
                    />
                  </label>
                  <label className="flex items-center gap-1.5 pb-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={editingGroup.isRequired}
                      onChange={(event) => setEditingGroup({ ...editingGroup, isRequired: event.target.checked })}
                    />
                    <span>{t('modifiers.required')}</span>
                  </label>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={saveGroup}
                    className="rounded-md border border-neutral-900 bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
                  >
                    {t('modifiers.save')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingGroup(null)}
                    className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs"
                  >
                    {t('common.cancel')}
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold">{group.nameAr || group.name}</p>
                    <span className="text-[11px] text-neutral-500">{group.name}</span>
                    <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[11px] text-neutral-600">
                      {group.isRequired ? t('modifiers.required') : t('modifiers.optional')}
                    </span>
                    <span className="text-[11px] text-neutral-500">
                      {t('modifiers.range', { min: group.minSelect, max: group.maxSelect })}
                    </span>
                    <span className="text-[11px] text-neutral-500">
                      {t('modifiers.usedBy', { count: group.productIds.length })}
                    </span>
                    {!group.isActive ? (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-800">
                        {t('modifiers.inactive')}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-1 text-[11px]">
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() =>
                        setEditingGroup({
                          id: group.id,
                          name: group.name,
                          nameAr: group.nameAr ?? '',
                          isRequired: group.isRequired,
                          minSelect: String(group.minSelect),
                          maxSelect: String(group.maxSelect),
                        })
                      }
                      className="rounded border border-neutral-200 px-1.5 py-0.5"
                    >
                      {t('modifiers.edit')}
                    </button>
                    <button type="button" disabled={pending} onClick={() => toggleGroup(group)} className="rounded border border-neutral-200 px-1.5 py-0.5">
                      {group.isActive ? t('modifiers.disable') : t('modifiers.enable')}
                    </button>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => removeGroup(group)}
                      className="rounded border border-red-200 px-1.5 py-0.5 text-red-600"
                    >
                      {t('modifiers.delete')}
                    </button>
                  </div>
                </div>
              )}

              <ul className="flex flex-wrap gap-1.5">
                {group.modifiers.length === 0 ? (
                  <li className="text-[11px] text-neutral-400">{t('modifiers.noOptions')}</li>
                ) : (
                  group.modifiers.map((option) =>
                    editingOption?.id === option.id ? (
                      <li key={option.id} className="flex flex-wrap items-end gap-1.5 rounded-lg border border-neutral-300 bg-neutral-50 p-1.5">
                        <input
                          className="w-28 rounded-md border border-neutral-300 px-2 py-1 text-xs"
                          value={editingOption.name}
                          onChange={(event) => setEditingOption({ ...editingOption, name: event.target.value })}
                        />
                        <input
                          className="w-28 rounded-md border border-neutral-300 px-2 py-1 text-xs"
                          value={editingOption.nameAr}
                          onChange={(event) => setEditingOption({ ...editingOption, nameAr: event.target.value })}
                        />
                        <input
                          className="w-16 rounded-md border border-neutral-300 px-2 py-1 text-xs"
                          inputMode="decimal"
                          value={editingOption.price}
                          onChange={(event) => setEditingOption({ ...editingOption, price: event.target.value })}
                        />
                        <label className="flex items-center gap-1 text-[11px]">
                          <input
                            type="checkbox"
                            checked={editingOption.isDefault}
                            onChange={(event) => setEditingOption({ ...editingOption, isDefault: event.target.checked })}
                          />
                          {t('modifiers.default')}
                        </label>
                        <button type="button" disabled={pending} onClick={saveOption} className="rounded bg-neutral-900 px-2 py-1 text-[11px] font-medium text-white disabled:opacity-50">
                          {t('modifiers.save')}
                        </button>
                        <button type="button" onClick={() => setEditingOption(null)} className="rounded border border-neutral-300 px-2 py-1 text-[11px]">
                          {t('common.cancel')}
                        </button>
                      </li>
                    ) : (
                      <li
                        key={option.id}
                        className="flex items-center gap-1.5 rounded-lg border border-neutral-200 bg-neutral-50 px-2 py-1 text-xs"
                      >
                        <span className={option.isActive ? '' : 'text-neutral-400 line-through'}>
                          {option.nameAr || option.name} · <bdi>{price(option.priceDeltaMinor)}</bdi>
                          {option.isDefault ? ` · ${t('modifiers.default')}` : ''}
                        </span>
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() =>
                            setEditingOption({
                              id: option.id,
                              groupId: group.id,
                              name: option.name,
                              nameAr: option.nameAr ?? '',
                              price: (option.priceDeltaMinor / 100).toString(),
                              isDefault: option.isDefault,
                            })
                          }
                          className="text-[11px] text-neutral-500 underline"
                        >
                          {t('modifiers.edit')}
                        </button>
                        <button
                          type="button"
                          disabled={pending}
                          onClick={() => removeOption(option)}
                          className="text-[11px] text-red-600 underline"
                        >
                          {t('modifiers.delete')}
                        </button>
                      </li>
                    ),
                  )
                )}
                {optionForm?.groupId === group.id ? (
                  <li className="flex flex-wrap items-end gap-1.5 rounded-lg border border-neutral-300 bg-white p-1.5">
                    <input
                      className="w-28 rounded-md border border-neutral-300 px-2 py-1 text-xs"
                      placeholder={t('modifiers.optionName')}
                      value={optionForm.name}
                      onChange={(event) => setOptionForm({ ...optionForm, name: event.target.value })}
                    />
                    <input
                      className="w-28 rounded-md border border-neutral-300 px-2 py-1 text-xs"
                      placeholder={t('modifiers.optionNameAr')}
                      value={optionForm.nameAr}
                      onChange={(event) => setOptionForm({ ...optionForm, nameAr: event.target.value })}
                    />
                    <input
                      className="w-16 rounded-md border border-neutral-300 px-2 py-1 text-xs"
                      inputMode="decimal"
                      placeholder="0"
                      value={optionForm.price}
                      onChange={(event) => setOptionForm({ ...optionForm, price: event.target.value })}
                    />
                    <label className="flex items-center gap-1 text-[11px]">
                      <input
                        type="checkbox"
                        checked={optionForm.isDefault}
                        onChange={(event) => setOptionForm({ ...optionForm, isDefault: event.target.checked })}
                      />
                      {t('modifiers.default')}
                    </label>
                    <button type="button" disabled={pending} onClick={addOption} className="rounded bg-neutral-900 px-2 py-1 text-[11px] font-medium text-white disabled:opacity-50">
                      {t('modifiers.save')}
                    </button>
                    <button type="button" onClick={() => setOptionForm(null)} className="rounded border border-neutral-300 px-2 py-1 text-[11px]">
                      {t('common.cancel')}
                    </button>
                  </li>
                ) : (
                  <li>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => setOptionForm({ groupId: group.id, name: '', nameAr: '', price: '', isDefault: false })}
                      className="rounded border border-neutral-300 px-2 py-1 text-[11px]"
                    >
                      {t('modifiers.addOption')}
                    </button>
                  </li>
                )}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
