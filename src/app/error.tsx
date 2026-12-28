'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { useI18n } from '@/lib/i18n/client';

/**
 * Last line of defence.
 *
 * A page that fails to load should not show a stack trace to a waiter mid
 * service. The message stays plain, the retry re-runs the server component, and
 * the digest is shown so a report can be matched to the server log.
 */
export default function ErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { t } = useI18n();

  useEffect(() => {
    // Keep the detail in the console for whoever is debugging; the screen stays calm.
    console.error('page error', error);
  }, [error]);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-lg font-semibold">{t('error.title')}</h1>
      <p className="max-w-md text-sm text-neutral-500">{t('error.body')}</p>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={reset}
          className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white"
        >
          {t('error.retry')}
        </button>
        <Link href="/" className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium">
          {t('error.home')}
        </Link>
      </div>
      {error.digest ? (
        <p className="text-[11px] text-neutral-400" dir="ltr">
          {t('error.reference')}: {error.digest}
        </p>
      ) : null}
    </main>
  );
}
