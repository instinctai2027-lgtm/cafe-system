'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { translate } from '@/lib/i18n/dictionary';
import { messageForCode } from '@/lib/ui/error-message';
import { roleLabel } from '@/lib/i18n/roles';
import type { Locale } from '@/lib/i18n/dictionary';
import { PasswordField } from '@/components/password-field';

const STAFF_ROLES = ['BRANCH_MANAGER', 'CASHIER', 'WAITER', 'BARISTA'] as const;

/**
 * An owner sees every branch of the organisation, so the role carries no branch
 * at all. Only an owner may create another owner: the server enforces it, and the
 * screen only offers it to someone who can actually do it.
 */
function rolesFor(canCreateOwner: boolean): string[] {
  return canCreateOwner ? ['OWNER', ...STAFF_ROLES] : [...STAFF_ROLES];
}



type Translate = (key: Parameters<typeof translate>[1]) => string;

/**
 * Sends a change and returns what to tell the person, or null when it worked.
 * The server answers with a code, never with a sentence, so the same refusal
 * reads correctly in Arabic and in English.
 */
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

export function AddPersonForm({
  locale,
  branches,
  canCreateOwner,
}: {
  locale: Locale;
  branches: { id: string; name: string }[];
  canCreateOwner: boolean;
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
            // An owner is tenant-wide: no branch, on purpose.
            branchId: form.roleCode === 'OWNER' ? null : form.branchId || null,
          }, t);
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
        <PasswordField
          required
          autoComplete="new-password"
          dir="ltr"
          value={form.password}
          onChange={(event) => setForm({ ...form, password: event.target.value })}
          wrapperClassName="inline-block"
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
          {rolesFor(canCreateOwner).map((role) => (
            <option key={role} value={role}>
              {roleLabel(role, locale)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('users.branch')}</span>
        <select
          value={form.roleCode === 'OWNER' ? '' : form.branchId}
          disabled={form.roleCode === 'OWNER'}
          onChange={(event) => setForm({ ...form, branchId: event.target.value })}
          className="rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
        >
          <option value="">{t('users.allBranches')}</option>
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
  canCreateOwner,
  walletNumber,
  instapayHandle,
}: {
  locale: Locale;
  userId: string;
  isActive: boolean;
  branches: { id: string; name: string }[];
  currentRole: string;
  currentBranchId: string;
  canCreateOwner: boolean;
  walletNumber: string | null;
  instapayHandle: string | null;
}) {
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [role, setRole] = useState(currentRole);
  const [branchId, setBranchId] = useState(currentBranchId);
  const [newPassword, setNewPassword] = useState('');
  const [newPin, setNewPin] = useState('');
  const [wallet, setWallet] = useState(walletNumber ?? '');
  const [instapay, setInstapay] = useState(instapayHandle ?? '');
  const [notice, setNotice] = useState<string | null>(null);

  return (
    <div className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-1">
      <select
        value={role}
        onChange={(event) => setRole(event.target.value)}
        aria-label={t('users.role')}
        className="rounded-md border border-neutral-300 px-1.5 py-1 text-[11px]"
      >
        {rolesFor(canCreateOwner || currentRole === 'OWNER').map((option) => (
          <option key={option} value={option}>
            {roleLabel(option, locale)}
          </option>
        ))}
      </select>
      <select
        value={role === 'OWNER' ? '' : branchId}
        disabled={role === 'OWNER'}
        onChange={(event) => setBranchId(event.target.value)}
        aria-label={t('users.branch')}
        className="rounded-md border border-neutral-300 px-1.5 py-1 text-[11px]"
      >
        <option value="">{t('users.allBranches')}</option>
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
            setNotice(await send(`/api/admin/people/${userId}`, 'PATCH', {
              roleCode: role,
              branchId: role === 'OWNER' ? null : branchId || null,
            }, t));
            router.refresh();
          })
        }
        className="rounded-md border border-neutral-300 px-2 py-1 text-[11px] disabled:opacity-50"
      >
        {t('users.changeRole')}
      </button>
      </div>
      <div className="flex items-center gap-1">
      <PasswordField
        value={newPassword}
        onChange={(event) => setNewPassword(event.target.value)}
        placeholder={t('users.newPassword')}
        dir="ltr"
        autoComplete="new-password"
        wrapperClassName="inline-block"
        className="w-28 rounded-md border border-neutral-300 px-1.5 py-1 text-[11px]"
      />
      <button
        type="button"
        disabled={pending || newPassword.length < 10}
        onClick={() =>
          startTransition(async () => {
            setNotice(await send(`/api/admin/people/${userId}`, 'PATCH', { password: newPassword }, t));
            setNewPassword('');
            router.refresh();
          })
        }
        className="rounded-md border border-neutral-300 px-2 py-1 text-[11px] disabled:opacity-50"
      >
        {t('users.resetPassword')}
      </button>
      <PasswordField
        value={newPin}
        onChange={(event) => setNewPin(event.target.value.replace(/\D/g, '').slice(0, 6))}
        placeholder={t('users.newPin')}
        inputMode="numeric"
        dir="ltr"
        autoComplete="off"
        wrapperClassName="inline-block"
        className="w-20 rounded-md border border-neutral-300 px-1.5 py-1 text-[11px]"
      />
      <button
        type="button"
        disabled={pending || newPin.length < 4}
        onClick={() =>
          startTransition(async () => {
            setNotice(await send(`/api/admin/people/${userId}`, 'PATCH', { pin: newPin }, t));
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
            setNotice(await send(`/api/admin/people/${userId}`, 'PATCH', { isActive: !isActive }, t));
            router.refresh();
          })
        }
        className="rounded-md border border-neutral-300 px-2 py-1 text-[11px] disabled:opacity-50"
      >
        {isActive ? t('users.deactivate') : t('users.activate')}
      </button>
      </div>
      <div className="flex items-center gap-1">
        <input
          value={wallet}
          onChange={(event) => setWallet(event.target.value)}
          placeholder={t('users.walletNumber')}
          dir="ltr"
          inputMode="tel"
          className="w-32 rounded-md border border-neutral-300 px-1.5 py-1 text-[11px]"
        />
        <input
          value={instapay}
          onChange={(event) => setInstapay(event.target.value)}
          placeholder={t('users.instapayHandle')}
          dir="ltr"
          className="w-32 rounded-md border border-neutral-300 px-1.5 py-1 text-[11px]"
        />
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              setNotice(
                await send(
                  `/api/admin/people/${userId}`,
                  'PATCH',
                  { walletNumber: wallet || null, instapayHandle: instapay || null },
                  t,
                ),
              );
              router.refresh();
            })
          }
          className="rounded-md border border-neutral-300 px-2 py-1 text-[11px] disabled:opacity-50"
        >
          {t('users.saveCollection')}
        </button>
      </div>
      {notice ? <span className="text-[11px] text-red-700">{notice}</span> : null}
    </div>
  );
}
