'use client';

import { useState } from 'react';

import { useI18n } from '@/lib/i18n/client';
import { copyText } from '@/lib/ui/clipboard';

/**
 * "My screen": the QR for this cashier's own customer display.
 *
 * The cashier opens it at the till, the tablet or second screen in front of the
 * customer scans it once and stays paired. The link is shown as well, with a copy
 * button, for a device that cannot scan.
 */
export function MyScreen() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ url: string; svg: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = async () => {
    setOpen(true);
    if (data) return;
    try {
      const response = await fetch('/api/display/qr', { cache: 'no-store' });
      if (!response.ok) throw new Error('failed');
      const body = (await response.json()) as { data?: { url: string; svg: string } };
      if (body.data) setData(body.data);
      else throw new Error('failed');
    } catch {
      setError(t('cashier.noScreen'));
    }
  };

  const copy = async () => {
    if (!data) return;
    const result = await copyText(data.url);
    if (result === 'manual') {
      setError(t('screens.copyManual'));
      return;
    }
    setError(null);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void load()}
        aria-label={t('cashier.myScreen')}
        title={t('cashier.myScreen')}
        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-neutral-300 px-2.5 text-xs font-medium"
      >
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" className="h-4 w-4">
          <rect x="2.5" y="4" width="19" height="12" rx="2" />
          <path d="M8 20h8M12 16v4" />
        </svg>
        {t('cashier.myScreen')}
      </button>

      {open ? (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
          <div className="flex w-full max-w-sm flex-col gap-4 rounded-2xl bg-white p-5 text-center">
            <div className="flex items-start justify-between">
              <h2 className="text-base font-semibold">{t('cashier.myScreenTitle')}</h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={t('common.close')}
                className="rounded-lg border border-neutral-300 px-2 py-1 text-xs"
              >
                ✕
              </button>
            </div>

            {error ? <p className="text-sm text-red-600">{error}</p> : null}

            {data ? (
              <>
                <p className="text-xs text-neutral-500">{t('cashier.myScreenHint')}</p>
                <div
                  aria-hidden="true"
                  className="mx-auto w-56 [&>svg]:h-full [&>svg]:w-full"
                  dangerouslySetInnerHTML={{ __html: data.svg }}
                />
                <code dir="ltr" className="block truncate rounded bg-neutral-50 px-2 py-1 text-[11px] text-neutral-600">
                  {data.url}
                </code>
                <button
                  type="button"
                  onClick={() => void copy()}
                  className="rounded-xl bg-neutral-900 px-4 py-2.5 text-sm font-medium text-white"
                >
                  {copied ? t('screens.copied') : t('screens.copy')}
                </button>
              </>
            ) : !error ? (
              <p className="text-sm text-neutral-400">{t('common.loading')}</p>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
