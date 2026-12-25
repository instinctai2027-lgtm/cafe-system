'use client';

import { useState, useTransition } from 'react';

import { translate } from '@/lib/i18n/dictionary';
import { messageForCode } from '@/lib/ui/error-message';
import type { Locale } from '@/lib/i18n/dictionary';

interface Verification {
  ok: boolean;
  checked: number;
  legacyPrefix: number;
  brokenAtIndex: number | null;
  brokenAtId: string | null;
  reason: 'missing_hash' | 'broken_link' | 'broken_hash' | null;
}

export function ChainStatus({ locale }: { locale: Locale }) {
  const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
    translate(locale, key, params);
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<Verification | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 bg-white p-3">
      <div>
        <h2 className="text-sm font-semibold">{t('audit.chainTitle')}</h2>
        <p className="text-xs text-neutral-500">
          {result
            ? result.ok
              ? t('audit.chainOk', { checked: result.checked, legacy: result.legacyPrefix })
              : t('audit.chainBroken', {
                  index: result.brokenAtIndex ?? 0,
                  reason: result.reason ?? 'unknown',
                })
            : t('audit.chainIdle')}
        </p>
        {result && !result.ok && result.brokenAtId ? (
          <p className="text-[11px] text-neutral-400" dir="ltr">
            {result.brokenAtId}
          </p>
        ) : null}
        {error ? <p className="text-xs text-red-600">{error}</p> : null}
      </div>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            setError(null);
            try {
              // A broken chain answers 409 with the same body shape, so the status is
              // read but not treated as a failure: the body carries the verdict.
              const response = await fetch('/api/audit/verify');
              const payload = (await response.json()) as { data?: Verification; error?: { code?: string } };
              if (payload.data) setResult(payload.data);
              else setError(messageForCode(payload.error?.code, t, 'audit.chainError'));
            } catch {
              setError(t('audit.chainError'));
            }
          })
        }
        className="rounded-md border border-neutral-900 bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
      >
        {pending ? t('audit.verifying') : t('audit.verify')}
      </button>
    </section>
  );
}
