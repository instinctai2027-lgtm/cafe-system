'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

import { apiFetch } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';
import { errorMessage } from '@/lib/ui/error-message';

/**
 * The public address form.
 *
 * The tunnel's own address is offered as a suggestion, never applied on its own:
 * changing it invalidates every printed code, so the owner makes that decision.
 */
export function PublicLinkScreen({
  stored,
  live,
  effective,
  stale,
}: {
  stored: string | null;
  live: string | null;
  effective: string | null;
  stale: boolean;
}) {
  const { t } = useI18n();
  const router = useRouter();
  const [url, setUrl] = useState(stored ?? '');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  async function save(value: string | null): Promise<void> {
    setBusy(true);
    setNotice(null);
    try {
      await apiFetch('/api/admin/public-link', { method: 'POST', body: JSON.stringify({ url: value }) });
      setNotice({ tone: 'ok', text: t('link.saved') });
      router.refresh();
    } catch (caught) {
      setNotice({ tone: 'error', text: errorMessage(caught, t, 'link.failed') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="flex max-w-2xl flex-col gap-4">
      <header>
        <h1 className="text-lg font-semibold">{t('link.title')}</h1>
        <p className="text-sm text-neutral-500">{t('link.subtitle')}</p>
      </header>

      {stale ? (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {t('link.stale')}
        </p>
      ) : null}

      {!live ? (
        <p className="rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-2 text-sm text-neutral-600">
          {t('link.noTunnel')}
        </p>
      ) : null}

      {notice ? (
        <p
          className={`rounded-lg border px-3 py-2 text-sm ${
            notice.tone === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          {notice.text}
        </p>
      ) : null}

      <div className="rounded-xl border border-neutral-200 bg-white p-3 text-sm">
        <p className="text-xs text-neutral-500">{t('link.current')}</p>
        <p dir="ltr" className="mt-1 font-medium">
          {effective ?? '—'}
        </p>
        <p className="mt-1 text-xs text-neutral-500">
          {t('link.storedLabel')}: <span dir="ltr">{stored ?? '—'}</span> · {t('link.liveLabel')}:{' '}
          <span dir="ltr">{live ?? '—'}</span>
        </p>
      </div>

      <div className="rounded-xl border border-neutral-200 bg-white p-3">
        <label className="flex flex-col gap-1 text-xs text-neutral-500">
          {t('link.field')}
          <input
            dir="ltr"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            placeholder="https://example.ngrok-free.app"
            className="rounded-md border border-neutral-300 px-2 py-1.5 text-sm"
          />
        </label>
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void save(url.trim() || null)}
            className="rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
          >
            {t('link.save')}
          </button>
          {live ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setUrl(live);
                void save(live);
              }}
              className="rounded-md border border-neutral-900 px-3 py-1.5 text-xs font-medium"
            >
              {t('link.useLive')}
            </button>
          ) : null}
          <a
            href="/admin/screens"
            className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs font-medium"
          >
            {t('link.codes')}
          </a>
          <a href="/print/tables" target="_blank" rel="noreferrer" className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs font-medium">
            {t('link.print')}
          </a>
        </div>
        <p className="mt-2 text-[11px] text-neutral-500">{t('link.hint')}</p>
      </div>
    </main>
  );
}
