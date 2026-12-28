'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { translate } from '@/lib/i18n/dictionary';
import { messageForCode } from '@/lib/ui/error-message';
import type { Locale } from '@/lib/i18n/dictionary';

type Branch = {
  id: string;
  name: string;
  code: string;
  currency: string;
  timezone: string;
  serviceChargeBp: number;
  taxRateBp: number;
  serviceMode: 'WAITER_SERVICE' | 'SELF_SERVICE';
  deliveryScanRequired: boolean;
  address: string | null;
  phone: string | null;
  receiptHeader: string | null;
  receiptFooter: string | null;
  isActive: boolean;
  loyaltyPointsPerUnit: number;
  loyaltyMaxRedeemBp: number;
  loyaltyPointValueMinor: number;
};

type Translate = (key: Parameters<typeof translate>[1]) => string;

/** As in the people screen: the server sends a code, the screen sends a sentence. */
async function send(url: string, method: string, body: unknown, t: Translate): Promise<string | null> {
  const response = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (response.ok) return null;
  const payload = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
  return messageForCode(payload?.error?.code, t, 'error.unknown');
}

function percent(bp: number): string {
  return (bp / 100).toFixed(2);
}

export function CreateBranchForm({ locale }: { locale: Locale }) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', code: '', currency: 'EGP', timezone: 'Africa/Cairo' });

  return (
    <form
      className="flex flex-wrap items-end gap-2 rounded-xl border border-neutral-200 bg-white p-3"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          const error = await send('/api/branches', 'POST', form, t);
          setMessage(error ?? t('users.saved'));
          if (!error) {
            setForm({ name: '', code: '', currency: 'EGP', timezone: 'Africa/Cairo' });
            router.refresh();
          }
        });
      }}
    >
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('branches.name')}</span>
        <input
          required
          value={form.name}
          onChange={(event) => setForm({ ...form, name: event.target.value })}
          className="w-48 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('branches.code')}</span>
        <input
          required
          dir="ltr"
          value={form.code}
          onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase() })}
          className="w-32 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('branches.currency')}</span>
        <input
          dir="ltr"
          value={form.currency}
          onChange={(event) => setForm({ ...form, currency: event.target.value.toUpperCase() })}
          className="w-20 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('branches.timezone')}</span>
        <input
          dir="ltr"
          value={form.timezone}
          onChange={(event) => setForm({ ...form, timezone: event.target.value })}
          className="w-44 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
        />
      </label>
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        {t('branches.create')}
      </button>
      {message ? <span className="text-xs text-neutral-500">{message}</span> : null}
    </form>
  );
}

export function BranchSettings({ locale, branch }: { locale: Locale; branch: Branch }) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: branch.name,
    currency: branch.currency,
    timezone: branch.timezone,
    taxPercent: percent(branch.taxRateBp),
    servicePercent: percent(branch.serviceChargeBp),
    serviceMode: branch.serviceMode,
    deliveryScanRequired: branch.deliveryScanRequired,
    address: branch.address ?? '',
    phone: branch.phone ?? '',
    receiptHeader: branch.receiptHeader ?? '',
    receiptFooter: branch.receiptFooter ?? '',
    loyaltyPoints: String(branch.loyaltyPointsPerUnit),
    loyaltyMaxPercent: percent(branch.loyaltyMaxRedeemBp),
    pointValue: (branch.loyaltyPointValueMinor / 100).toFixed(2),
  });

  return (
    <form
      className="flex flex-wrap items-end gap-2 border-t border-neutral-100 px-3 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          const error = await send(`/api/branches/${branch.id}`, 'PATCH', {
            name: form.name,
            currency: form.currency,
            timezone: form.timezone,
            taxRateBp: Math.round(Number(form.taxPercent) * 100),
            serviceChargeBp: Math.round(Number(form.servicePercent) * 100),
            serviceMode: form.serviceMode,
            deliveryScanRequired: form.deliveryScanRequired,
            address: form.address || null,
            phone: form.phone || null,
            receiptHeader: form.receiptHeader || null,
            receiptFooter: form.receiptFooter || null,
            loyaltyPointsPerUnit: Math.max(0, Math.round(Number(form.loyaltyPoints) || 0)),
            loyaltyMaxRedeemBp: Math.round(Number(form.loyaltyMaxPercent) * 100),
            loyaltyPointValueMinor: Math.round(Number(form.pointValue) * 100),
          }, t);
          setMessage(error ?? t('users.saved'));
          if (!error) router.refresh();
        });
      }}
    >
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('branches.name')}</span>
        <input
          value={form.name}
          onChange={(event) => setForm({ ...form, name: event.target.value })}
          className="w-40 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('branches.serviceMode')}</span>
        <select
          value={form.serviceMode}
          onChange={(event) =>
            setForm({ ...form, serviceMode: event.target.value as 'WAITER_SERVICE' | 'SELF_SERVICE' })
          }
          className="rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
        >
          <option value="WAITER_SERVICE">{t('branches.modeWaiter')}</option>
          <option value="SELF_SERVICE">{t('branches.modeSelf')}</option>
        </select>
      </label>
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={form.deliveryScanRequired}
          onChange={(event) => setForm({ ...form, deliveryScanRequired: event.target.checked })}
          className="h-4 w-4"
        />
        <span className="text-neutral-600">{t('branches.deliveryScan')}</span>
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('branches.tax')}</span>
        <input
          dir="ltr"
          inputMode="decimal"
          value={form.taxPercent}
          onChange={(event) => setForm({ ...form, taxPercent: event.target.value })}
          className="w-20 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('branches.service')}</span>
        <input
          dir="ltr"
          inputMode="decimal"
          value={form.servicePercent}
          onChange={(event) => setForm({ ...form, servicePercent: event.target.value })}
          className="w-20 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('branches.address')}</span>
        <input
          value={form.address}
          onChange={(event) => setForm({ ...form, address: event.target.value })}
          className="w-56 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('branches.phone')}</span>
        <input
          dir="ltr"
          value={form.phone}
          onChange={(event) => setForm({ ...form, phone: event.target.value })}
          className="w-32 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('branches.timezone')}</span>
        <input
          dir="ltr"
          value={form.timezone}
          onChange={(event) => setForm({ ...form, timezone: event.target.value })}
          className="w-44 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('branches.receiptHeader')}</span>
        <input
          value={form.receiptHeader}
          onChange={(event) => setForm({ ...form, receiptHeader: event.target.value })}
          className="w-40 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('branches.receiptFooter')}</span>
        <input
          value={form.receiptFooter}
          onChange={(event) => setForm({ ...form, receiptFooter: event.target.value })}
          className="w-48 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('branches.loyaltyPoints')}</span>
        <input
          className="w-24 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
          inputMode="numeric"
          value={form.loyaltyPoints}
          onChange={(event) => setForm({ ...form, loyaltyPoints: event.target.value })}
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('branches.loyaltyMax')}</span>
        <input
          className="w-24 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
          inputMode="decimal"
          value={form.loyaltyMaxPercent}
          onChange={(event) => setForm({ ...form, loyaltyMaxPercent: event.target.value })}
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('branches.pointValue')}</span>
        <input
          className="w-24 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
          inputMode="decimal"
          value={form.pointValue}
          onChange={(event) => setForm({ ...form, pointValue: event.target.value })}
        />
      </label>
      <button
        type="submit"
        disabled={pending}
        className="rounded-md border border-neutral-900 bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        {t('branches.save')}
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const error = await send(`/api/branches/${branch.id}`, 'PATCH', { isActive: !branch.isActive }, t);
            setMessage(error ?? t('users.saved'));
            router.refresh();
          })
        }
        className="rounded-md border border-neutral-300 px-3 py-2 text-sm disabled:opacity-50"
      >
        {branch.isActive ? t('branches.close') : t('branches.reopen')}
      </button>
      {message ? <span className="text-xs text-neutral-500">{message}</span> : null}
    </form>
  );
}
