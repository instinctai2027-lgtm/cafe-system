'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch, ApiError } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';

interface CodeView {
  id: string;
  code: string;
  mode: 'ONE_TIME' | 'STANDING';
  kind: 'PERCENT' | 'AMOUNT';
  label: string;
  reason: string;
  usedCount: number;
  maxUses: number | null;
  expiresAt: string | null;
  revokedAt: string | null;
  spent: boolean;
}

export default function DiscountCodesPage() {
  const { t } = useI18n();
  const [codes, setCodes] = useState<CodeView[]>([]);
  const [code, setCode] = useState('');
  const [mode, setMode] = useState<'ONE_TIME' | 'STANDING'>('ONE_TIME');
  const [kind, setKind] = useState<'PERCENT' | 'AMOUNT'>('PERCENT');
  const [value, setValue] = useState('10');
  const [reason, setReason] = useState('');
  const [expires, setExpires] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const data = await apiFetch<{ codes: CodeView[] }>('/api/discount-codes');
    setCodes(data.codes);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function create() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const minor = Math.round(Number.parseFloat(value) * 100);
      if (!Number.isFinite(minor) || minor <= 0) throw new Error(t('codes.valueNeeded'));
      await apiFetch('/api/discount-codes', {
        method: 'POST',
        body: JSON.stringify({
          code: code.trim().toUpperCase(),
          mode,
          kind,
          value: minor,
          reason: reason.trim(),
          ...(expires
            ? {
                expiresAt: (() => {
                  if (!/^\d{4}-\d{2}-\d{2}$/.test(expires.trim())) {
                    throw new Error(t('codes.expiresFormat'));
                  }
                  return new Date(`${expires.trim()}T23:59:59`).toISOString();
                })(),
              }
            : {}),
        }),
      });
      setMessage(t('codes.created', { code: code.trim().toUpperCase() }));
      setCode('');
      setReason('');
      setExpires('');
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError || caught instanceof Error ? caught.message : t('codes.createFailed'));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/discount-codes/${id}`, { method: 'DELETE' });
      await load();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : t('codes.createFailed'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">{t('codes.title')}</h1>
        <p className="text-sm text-neutral-500">{t('codes.subtitle')}</p>
      </div>

      {message ? <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{message}</p> : null}
      {error ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

      <section className="rounded-xl border border-neutral-200 bg-white p-4">
        <h2 className="text-sm font-semibold">{t('codes.new')}</h2>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-neutral-500">{t('codes.code')}</span>
            <input
              value={code}
              onChange={(event) => setCode(event.target.value.toUpperCase())}
              placeholder="BLCKFRIDY10"
              className="rounded border border-neutral-300 px-2 py-1.5 text-sm uppercase"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-neutral-500">{t('codes.kind')}</span>
            <div className="flex gap-1">
              {(['ONE_TIME', 'STANDING'] as const).map((entry) => (
                <button
                  key={entry}
                  type="button"
                  onClick={() => setMode(entry)}
                  className={`flex-1 rounded border px-2 py-1.5 text-xs font-medium ${
                    mode === entry ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300'
                  }`}
                >
                  {entry === 'ONE_TIME' ? t('codes.oneTime') : t('codes.standing')}
                </button>
              ))}
            </div>
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-neutral-500">{t('codes.discount')}</span>
            <div className="flex gap-1">
              {(['PERCENT', 'AMOUNT'] as const).map((entry) => (
                <button
                  key={entry}
                  type="button"
                  onClick={() => setKind(entry)}
                  className={`flex-1 rounded border px-2 py-1.5 text-xs font-medium ${
                    kind === entry ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300'
                  }`}
                >
                  {entry === 'PERCENT' ? '%' : 'EGP'}
                </button>
              ))}
              <input
                value={value}
                onChange={(event) => setValue(event.target.value)}
                inputMode="decimal"
                className="w-24 rounded border border-neutral-300 px-2 py-1.5 text-sm"
              />
            </div>
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-neutral-500">{t('codes.reason')}</span>
            <input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={t('codes.reasonPlaceholder')}
              className="rounded border border-neutral-300 px-2 py-1.5 text-sm"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span className="text-neutral-500">{t('codes.expires')}</span>
            <input
              value={expires}
              onChange={(event) => setExpires(event.target.value)}
              placeholder="YYYY-MM-DD"
              inputMode="numeric"
              dir="ltr"
              className="rounded border border-neutral-300 px-2 py-1.5 text-sm"
            />
          </label>
        </div>
        <button
          type="button"
          disabled={busy || code.trim().length < 3 || reason.trim().length < 3}
          onClick={() => void create()}
          className="mt-3 rounded-lg bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {t('codes.create')}
        </button>
      </section>

      <section className="overflow-hidden rounded-xl border border-neutral-200 bg-white">
        <table className="w-full text-sm">
          <thead className="bg-neutral-50 text-xs text-neutral-500">
            <tr>
              <th className="px-3 py-2 text-start">{t('codes.code')}</th>
              <th className="px-3 py-2 text-start">{t('codes.discount')}</th>
              <th className="px-3 py-2 text-start">{t('codes.mode')}</th>
              <th className="px-3 py-2 text-start">{t('codes.used')}</th>
              <th className="px-3 py-2 text-start">{t('codes.status')}</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {codes.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-neutral-500">
                  {t('codes.none')}
                </td>
              </tr>
            ) : (
              codes.map((row) => (
                <tr key={row.id}>
                  <td className="px-3 py-2 font-mono text-xs">{row.code}</td>
                  <td className="px-3 py-2">{row.label}</td>
                  <td className="px-3 py-2 text-xs">
                    {row.mode === 'ONE_TIME' ? t('codes.oneTime') : t('codes.standing')}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {row.usedCount}
                    {row.maxUses === null ? '' : ` / ${row.maxUses}`}
                  </td>
                  <td className="px-3 py-2 text-xs">
                    {row.revokedAt ? t('codes.revoked') : row.spent ? t('codes.spent') : t('codes.active')}
                  </td>
                  <td className="px-3 py-2 text-end">
                    {row.revokedAt ? null : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void revoke(row.id)}
                        className="rounded border border-neutral-300 px-2 py-1 text-xs disabled:opacity-50"
                      >
                        {t('codes.revoke')}
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}
