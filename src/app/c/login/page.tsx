'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';

import { ApiError, apiFetch } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';

/**
 * Customer sign-in: the phone number, then the code that arrives on WhatsApp.
 *
 * This page belongs to the customer site, not the staff app: no staff chrome, no
 * staff session, and the only thing it can create is a customer session.
 */
export default function CustomerLoginPage() {
  const { t } = useI18n();
  const router = useRouter();
  const params = useSearchParams();
  const branchId = params.get('branch') ?? '';

  const [step, setStep] = useState<'phone' | 'code' | 'name'>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function requestCode(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/api/customer/otp', { method: 'POST', body: JSON.stringify({ branchId, phone }) });
      setStep('code');
      setNotice(t('c.codeSent'));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('error.unknown'));
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/api/customer/session', {
        method: 'POST',
        body: JSON.stringify({ branchId, phone, code }),
      });
      router.push('/c');
    } catch (caught) {
      // A number with no account yet: ask for the name before anything is created,
      // then send the same code with it. Nothing is stored in between.
      if (caught instanceof ApiError && caught.code === 'CUSTOMER_NAME_REQUIRED') {
        setStep('name');
        setNotice(t('c.namePrompt'));
      } else {
        setError(caught instanceof Error ? caught.message : t('error.unknown'));
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitName(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/api/customer/session', {
        method: 'POST',
        body: JSON.stringify({ branchId, phone, code, name: name.trim() }),
      });
      router.push('/c');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('error.unknown'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 px-6 py-10">
      <header className="flex flex-col gap-1 text-center">
        <h1 className="text-2xl font-semibold">{t('c.loginTitle')}</h1>
        <p className="text-sm text-neutral-500">{t('c.loginBody')}</p>
      </header>

      {step === 'phone' ? (
        <form onSubmit={requestCode} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{t('c.phoneLabel')}</span>
            <input
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              inputMode="tel"
              dir="ltr"
              placeholder="0101 234 5678"
              className="rounded-xl border border-neutral-300 px-3 py-2.5 text-base"
              required
            />
          </label>
          <button
            type="submit"
            disabled={busy || !branchId}
            className="rounded-xl bg-neutral-900 px-4 py-3 text-sm font-medium text-white disabled:opacity-50"
          >
            {busy ? t('common.loading') : t('c.sendCode')}
          </button>
          {!branchId ? (
            <p className="text-xs text-amber-700">
              {t('c.needBranch')}{' '}
              <Link href="/shop" className="underline">
                {t('shop.browseCafes')}
              </Link>
            </p>
          ) : null}
        </form>
      ) : step === 'name' ? (
        <form onSubmit={submitName} className="flex flex-col gap-3">
          {notice ? <p className="text-sm text-emerald-700">{notice}</p> : null}
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{t('c.nameLabel')}</span>
            <input
              value={name}
              onChange={(event) => setName(event.target.value.slice(0, 120))}
              autoFocus
              placeholder={t('c.namePlaceholder')}
              className="rounded-xl border border-neutral-300 px-3 py-2.5 text-base"
              required
            />
          </label>
          <button
            type="submit"
            disabled={busy || name.trim().length < 2}
            className="rounded-xl bg-neutral-900 px-4 py-3 text-sm font-medium text-white disabled:opacity-50"
          >
            {busy ? t('common.loading') : t('c.saveName')}
          </button>
        </form>
      ) : (
        <form onSubmit={submitCode} className="flex flex-col gap-3">
          {notice ? <p className="text-sm text-emerald-700">{notice}</p> : null}
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{t('c.codeLabel')}</span>
            <input
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
              inputMode="numeric"
              dir="ltr"
              placeholder="000000"
              className="rounded-xl border border-neutral-300 px-3 py-2.5 text-center text-xl tracking-[0.4em]"
              required
            />
          </label>
          <button
            type="submit"
            disabled={busy || code.length !== 6}
            className="rounded-xl bg-neutral-900 px-4 py-3 text-sm font-medium text-white disabled:opacity-50"
          >
            {busy ? t('common.loading') : t('c.signIn')}
          </button>
          <button
            type="button"
            onClick={() => setStep('phone')}
            className="text-xs text-neutral-500 underline"
          >
            {t('c.changeNumber')}
          </button>
        </form>
      )}

      {error ? <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    </main>
  );
}
