'use client';

import { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

import { apiFetch } from '@/lib/ui/api';
import { errorMessage } from '@/lib/ui/error-message';
import { useI18n } from '@/lib/i18n/client';

/**
 * Upload the cafe logo once; every screen reads it from there.
 *
 * The file is turned into a data URL in the browser and saved with the
 * organisation, so there is no file host to pay for and no upload path that
 * breaks on a redeploy. A transparent or white background is what the printed QR
 * needs, so the hint says so.
 */
export function BrandLogo({ initial }: { initial: string | null }) {
  const { t } = useI18n();
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(initial);
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pick = (file: File | null) => {
    setError(null);
    setMessage(null);
    if (!file) return;
    if (!/^image\/(png|jpeg|svg\+xml)$/.test(file.type)) {
      setError(t('brand.wrongType'));
      return;
    }
    if (file.size > 256 * 1024) {
      setError(t('brand.tooBig'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      setPreview(dataUrl);
      startTransition(async () => {
        try {
          await apiFetch('/api/brand/logo', { method: 'POST', body: JSON.stringify({ dataUrl }) });
          setMessage(t('brand.saved'));
          router.refresh();
        } catch (caught) {
          setError(errorMessage(caught, t, 'brand.saveFailed'));
        }
      });
    };
    reader.readAsDataURL(file);
  };

  const clear = () =>
    startTransition(async () => {
      try {
        await apiFetch('/api/brand/logo', { method: 'POST', body: JSON.stringify({ dataUrl: null }) });
        setPreview(null);
        setMessage(t('brand.cleared'));
        router.refresh();
      } catch (caught) {
        setError(errorMessage(caught, t, 'brand.saveFailed'));
      }
    });

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-neutral-200 bg-white p-4">
      <div>
        <h2 className="text-sm font-semibold">{t('brand.title')}</h2>
        <p className="text-xs text-neutral-500">{t('brand.subtitle')}</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-xl border border-dashed border-neutral-300 bg-neutral-50">
          {preview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt="" className="h-full w-full object-contain" />
          ) : (
            <span className="text-xs text-neutral-400">{t('brand.none')}</span>
          )}
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/svg+xml"
          className="hidden"
          onChange={(event) => pick(event.target.files?.[0] ?? null)}
        />
        <button
          type="button"
          disabled={pending}
          onClick={() => inputRef.current?.click()}
          className="rounded-lg bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {preview ? t('brand.replace') : t('brand.upload')}
        </button>
        {preview ? (
          <button
            type="button"
            disabled={pending}
            onClick={clear}
            className="rounded-lg border border-neutral-300 px-3 py-2 text-sm font-medium disabled:opacity-50"
          >
            {t('brand.remove')}
          </button>
        ) : null}
      </div>
      {message ? <p className="text-xs text-emerald-700">{message}</p> : null}
      {error ? <p className="text-xs text-red-600">{error}</p> : null}
      <p className="text-[11px] text-neutral-400">{t('brand.hint')}</p>
    </section>
  );
}
