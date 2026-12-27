'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { apiFetch } from '@/lib/ui/api';
import { errorMessage } from '@/lib/ui/error-message';
import { useI18n } from '@/lib/i18n/client';
import { PasswordField } from '@/components/password-field';

/**
 * The first run, on a database with nothing in it.
 *
 * Four answers and the cafe exists: who runs it, what the first branch is
 * called, and the account that owns both. The password is the owner's own, so
 * the app never hands anybody a password it chose.
 */
export function SetupForm() {
  const router = useRouter();
  const { t } = useI18n();
  const [organizationName, setOrganizationName] = useState('');
  const [branchName, setBranchName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (password !== confirm) {
      setError(t('setup.passwordMismatch'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/api/setup', {
        method: 'POST',
        body: JSON.stringify({ organizationName, branchName, ownerName, email, password }),
      });
      router.replace('/admin/dashboard');
      router.refresh();
    } catch (caught) {
      setError(errorMessage(caught, t, 'setup.error'));
    } finally {
      setBusy(false);
    }
  }

  const field = 'rounded-lg border border-neutral-300 bg-white px-3 py-2.5 text-base outline-none focus:border-neutral-900';

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium text-neutral-700">{t('setup.orgName')}</span>
        <input required value={organizationName} onChange={(e) => setOrganizationName(e.target.value)} className={field} />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium text-neutral-700">{t('setup.branchName')}</span>
        <input required value={branchName} onChange={(e) => setBranchName(e.target.value)} className={field} />
      </label>
      <div className="my-1 border-t border-neutral-200" />
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium text-neutral-700">{t('setup.ownerName')}</span>
        <input required value={ownerName} onChange={(e) => setOwnerName(e.target.value)} className={field} />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium text-neutral-700">{t('common.email')}</span>
        <input
          type="email"
          required
          autoComplete="username"
          dir="ltr"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={field}
        />
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium text-neutral-700">{t('common.password')}</span>
        <PasswordField
          required
          minLength={8}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={`w-full ${field}`}
          dir="ltr"
        />
        <span className="text-xs text-neutral-400">{t('setup.passwordHint')}</span>
      </label>
      <label className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium text-neutral-700">{t('setup.passwordConfirm')}</span>
        <PasswordField
          required
          minLength={8}
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          className={`w-full ${field}`}
          dir="ltr"
        />
      </label>
      {error ? <p className="text-sm text-red-600">{error}</p> : null}
      <button
        type="submit"
        disabled={busy}
        className="rounded-lg bg-neutral-900 px-4 py-3 text-base font-medium text-white disabled:opacity-60"
      >
        {busy ? t('setup.creating') : t('setup.create')}
      </button>
    </form>
  );
}
