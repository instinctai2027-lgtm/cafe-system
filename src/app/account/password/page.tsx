'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/ui/api';
import { errorMessage } from '@/lib/ui/error-message';

import { useI18n } from '@/lib/i18n/client';
import { PasswordField } from '@/components/password-field';
import { SignOutButton } from '@/components/sign-out-button';
import { LanguageToggle } from '@/components/language-toggle';

/**
 * The change-password screen.
 *
 * Reached two ways: deliberately, from the account menu, and forced, when the
 * account was created with a password somebody else chose. In the forced case the
 * app keeps sending the person here until they set their own.
 */
export default function ChangePasswordPage() {
  const router = useRouter();
  const { t } = useI18n();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function submit(): Promise<void> {
    setError(null);
    if (next.length < 10) {
      setError(t('account.tooShort'));
      return;
    }
    if (next !== again) {
      setError(t('account.mismatch'));
      return;
    }
    setBusy(true);
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
      setDone(true);
      router.push('/');
      router.refresh();
    } catch (caught) {
      // A wrong current password is the same code the login form sees, so it is
      // renamed here instead of telling a signed-in person their email is wrong.
      setError(errorMessage(caught, t, 'account.failed', { INVALID_CREDENTIALS: 'account.wrongCurrent' }));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex max-w-md flex-col gap-4 px-4 py-12">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">{t('account.title')}</h1>
          <p className="text-sm text-neutral-500">{t('account.subtitle')}</p>
        </div>
        {/* A shared tablet: the person who found the session open has to be able
            to leave it without setting somebody else's password. */}
        <div className="flex items-center gap-1">
          <LanguageToggle />
          <SignOutButton />
        </div>
      </div>

      {done ? <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{t('account.changed')}</p> : null}
      {error ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

      <label className="flex flex-col gap-1 text-sm">
        <span className="text-neutral-500">{t('account.current')}</span>
        <PasswordField
          value={current}
          onChange={(event) => setCurrent(event.target.value)}
          autoComplete="current-password"
          className="w-full rounded-lg border border-neutral-300 px-3 py-2"
          dir="ltr"
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-neutral-500">{t('account.next')}</span>
        <PasswordField
          value={next}
          onChange={(event) => setNext(event.target.value)}
          autoComplete="new-password"
          className="w-full rounded-lg border border-neutral-300 px-3 py-2"
          dir="ltr"
        />
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="text-neutral-500">{t('account.again')}</span>
        <PasswordField
          value={again}
          onChange={(event) => setAgain(event.target.value)}
          autoComplete="new-password"
          className="w-full rounded-lg border border-neutral-300 px-3 py-2"
          dir="ltr"
        />
      </label>

      <button
        type="button"
        disabled={busy || current.length === 0 || next.length === 0}
        onClick={() => void submit()}
        className="rounded-lg bg-neutral-900 px-4 py-3 text-sm font-medium text-white disabled:opacity-50"
      >
        {t('account.save')}
      </button>
    </main>
  );
}
