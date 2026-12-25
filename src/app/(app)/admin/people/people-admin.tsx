'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { translate } from '@/lib/i18n/dictionary';
import type { Locale } from '@/lib/i18n/dictionary';

const ROLES = ['BRANCH_MANAGER', 'CASHIER', 'WAITER', 'BARISTA'] as const;

async function send(url: string, method: string, body: unknown): Promise<string | null> {
  const response = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (response.ok) return null;
  const payload = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
  return payload?.error?.message ?? 'Something went wrong.';
}

export function AddPersonForm({
  locale,
  branches,
}: {
  locale: Locale;
  branches: { id: string; name: string }[];
}) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [form, setForm] = useState({
    email: '',
    fullName: '',
    password: '',
    roleCode: 'WAITER' as string,
    branchId: branches[0]?.id ?? '',
  });

  return (
    <form
      className="flex flex-wrap items-end gap-2 rounded-xl border border-neutral-200 bg-white p-3"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          const error = await send('/api/admin/people', 'POST', {
            ...form,
            branchId: form.branchId || null,
          });
          setMessage(error ?? t('users.saved'));
          if (!error) {
            setForm({ email: '', fullName: '', password: '', roleCode: 'WAITER', branchId: form.branchId });
            router.refresh();
          }
        });
      }}
    >
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('users.fullName')}</span>
        <input
          required
          value={form.fullName}
          onChange={(event) => setForm({ ...form, fullName: event.target.value })}
          className="w-44 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('users.email')}</span>
        <input
          required
          type="email"
          dir="ltr"
          value={form.email}
          onChange={(event) => setForm({ ...form, email: event.target.value })}
          className="w-56 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('users.password')}</span>
        <input
          required
          type="text"
          dir="ltr"
          value={form.password}
          onChange={(event) => setForm({ ...form, password: event.target.value })}
          className="w-40 rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
        />
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('users.role')}</span>
        <select
          value={form.roleCode}
          onChange={(event) => setForm({ ...form, roleCode: event.target.value })}
          className="rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
        >
          {ROLES.map((role) => (
            <option key={role} value={role}>
              {role.replace('_', ' ')}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('users.branch')}</span>
        <select
          value={form.branchId}
          onChange={(event) => setForm({ ...form, branchId: event.target.value })}
          className="rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
        >
          <option value="">{t('users.anyBranch')}</option>
          {branches.map((branch) => (
            <option key={branch.id} value={branch.id}>
              {branch.name}
            </option>
          ))}
        </select>
      </label>
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        {t('users.create')}
      </button>
      {message ? <span className="text-xs text-neutral-500">{message}</span> : null}
    </form>
  );
}

export function PersonControls({
  locale,
  userId,
  isActive,
  branches,
  currentRole,
  currentBranchId,
}: {
  locale: Locale;
  userId: string;
  isActive: boolean;
  branches: { id: string; name: string }[];
  currentRole: string;
  currentBranchId: string;
}) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [role, setRole] = useState(currentRole);
  const [branchId, setBranchId] = useState(currentBranchId || (branches[0]?.id ?? ''));
  const [newPassword, setNewPassword] = useState('');
  const [newPin, setNewPin] = useState('');

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-1">
      <select
        value={role}
        onChange={(event) => setRole(event.target.value)}
        aria-label={t('users.role')}
        className="rounded-md border border-neutral-300 px-1.5 py-1 text-[11px]"
      >
        {ROLES.map((option) => (
          <option key={option} value={option}>
            {option.replace('_', ' ')}
          </option>
        ))}
      </select>
      <select
        value={branchId}
        onChange={(event) => setBranchId(event.target.value)}
        aria-label={t('users.branch')}
        className="rounded-md border border-neutral-300 px-1.5 py-1 text-[11px]"
      >
        {branches.map((branch) => (
          <option key={branch.id} value={branch.id}>
            {branch.name}
          </option>
        ))}
      </select>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            await send(`/api/admin/people/${userId}`, 'PATCH', { roleCode: role, branchId: branchId || null });
            router.refresh();
          })
        }
        className="rounded-md border border-neutral-300 px-2 py-1 text-[11px] disabled:opacity-50"
      >
        {t('users.changeRole')}
      </button>
      </div>
      <div className="flex items-center gap-1">
      <input
        value={newPassword}
        onChange={(event) => setNewPassword(event.target.value)}
        placeholder={t('users.newPassword')}
        dir="ltr"
        className="w-28 rounded-md border border-neutral-300 px-1.5 py-1 text-[11px]"
      />
      <button
        type="button"
        disabled={pending || newPassword.length < 10}
        onClick={() =>
          startTransition(async () => {
            await send(`/api/admin/people/${userId}`, 'PATCH', { password: newPassword });
            setNewPassword('');
            router.refresh();
          })
        }
        className="rounded-md border border-neutral-300 px-2 py-1 text-[11px] disabled:opacity-50"
      >
        {t('users.resetPassword')}
      </button>
      <input
        value={newPin}
        onChange={(event) => setNewPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
        placeholder={t('users.newPin')}
        inputMode="numeric"
        dir="ltr"
        className="w-20 rounded-md border border-neutral-300 px-1.5 py-1 text-[11px]"
      />
      <button
        type="button"
        disabled={pending || newPin.length < 4}
        onClick={() =>
          startTransition(async () => {
            await send(`/api/admin/people/${userId}`, 'PATCH', { pin: newPin });
            setNewPin('');
            router.refresh();
          })
        }
        className="rounded-md border border-neutral-300 px-2 py-1 text-[11px] disabled:opacity-50"
      >
        {t('users.resetPin')}
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            await send(`/api/admin/people/${userId}`, 'PATCH', { isActive: !isActive });
            router.refresh();
          })
        }
        className="rounded-md border border-neutral-300 px-2 py-1 text-[11px] disabled:opacity-50"
      >
        {isActive ? t('users.deactivate') : t('users.activate')}
      </button>
      </div>
    </div>
  );
}
