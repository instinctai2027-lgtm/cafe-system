'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiFetch, ApiError } from '@/lib/ui/api';
import { errorMessage } from '@/lib/ui/error-message';

import { useI18n } from '@/lib/i18n/client';
import { DatePicker, formatDateLabel } from '@/components/date-picker';
import { formatMoney } from '@/lib/ui/format';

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
  createdAt: string;
}

interface Redemption {
  orderId: string;
  orderNumber: number;
  orderTotalMinor: number;
  appliedMinor: number;
  redeemedAt: string;
  redeemedBy: string | null;
}

interface CodeDetail extends CodeView {
  createdByName: string | null;
}

function isExpired(expiresAt: string | null): boolean {
  return expiresAt !== null && new Date(expiresAt).getTime() <= Date.now();
}

function datePart(iso: string): string {
  return iso.slice(0, 10);
}

export default function DiscountCodesPage() {
  const { t, locale } = useI18n();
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
  const [detail, setDetail] = useState<{ code: CodeDetail; redemptions: Redemption[] } | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);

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
          ...(expires ? { expiresAt: new Date(`${expires}T23:59:59`).toISOString() } : {}),
        }),
      });
      setMessage(t('codes.created', { code: code.trim().toUpperCase() }));
      setCode('');
      setReason('');
      setExpires('');
      await load();
    } catch (caught) {
      // A value this screen rejected itself is already translated; anything the
      // server refuses arrives as a code and is translated here.
      setError(
        caught instanceof ApiError
          ? errorMessage(caught, t, 'codes.createFailed')
          : caught instanceof Error
            ? caught.message
            : t('codes.createFailed'),
      );
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/discount-codes/${id}`, { method: 'DELETE' });
      setDetail(null);
      await load();
    } catch (caught) {
      setError(errorMessage(caught, t, 'codes.createFailed'));
    } finally {
      setBusy(false);
    }
  }

  async function openDetail(id: string) {
    setDetailBusy(true);
    setError(null);
    try {
      const data = await apiFetch<{ code: CodeDetail; redemptions: Redemption[] }>(`/api/discount-codes/${id}`);
      setDetail(data);
    } catch (caught) {
      setError(errorMessage(caught, t, 'codes.createFailed'));
    } finally {
      setDetailBusy(false);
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
          <div className="flex flex-col gap-1 text-xs">
            <span className="text-neutral-500">{t('codes.expires')}</span>
            <DatePicker
              value={expires}
              onChange={setExpires}
              label={t('codes.expires')}
              placeholder={t('date.pick')}
              testId="code-expiry"
            />
          </div>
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
              <th className="px-3 py-2 text-start">{t('codes.expiry')}</th>
              <th className="px-3 py-2 text-start">{t('codes.status')}</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {codes.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-neutral-500">
                  {t('codes.none')}
                </td>
              </tr>
            ) : (
              codes.map((row) => {
                const expired = isExpired(row.expiresAt);
                return (
                  <tr
                    key={row.id}
                    onClick={() => void openDetail(row.id)}
                    className={`cursor-pointer hover:bg-neutral-50 ${expired ? 'text-neutral-500' : ''}`}
                  >
                    <td className="px-3 py-2 font-mono text-xs">{row.code}</td>
                    <td className="px-3 py-2">{row.label}</td>
                    <td className="px-3 py-2 text-xs">
                      {row.mode === 'ONE_TIME' ? t('codes.oneTime') : t('codes.standing')}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {row.usedCount}
                      {row.maxUses === null ? '' : ` / ${row.maxUses}`}
                    </td>
                    <td className={`px-3 py-2 text-xs ${expired ? 'font-medium text-red-700' : ''}`}>
                      {row.expiresAt
                        ? formatDateLabel(datePart(row.expiresAt), locale)
                        : t('codes.noExpiry')}
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {row.revokedAt ? (
                        t('codes.revoked')
                      ) : expired ? (
                        <span className="font-medium text-red-700">{t('codes.expired')}</span>
                      ) : row.spent ? (
                        t('codes.spent')
                      ) : (
                        t('codes.active')
                      )}
                    </td>
                    <td className="px-3 py-2 text-end">
                      {row.revokedAt ? null : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={(event) => {
                            event.stopPropagation();
                            void revoke(row.id);
                          }}
                          className="rounded border border-neutral-300 px-2 py-1 text-xs disabled:opacity-50"
                        >
                          {t('codes.revoke')}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </section>

      {detail ? (
        <div
          className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-6"
          onClick={() => setDetail(null)}
        >
          <div
            className="flex max-h-[85dvh] w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-t-2xl bg-white p-4 sm:rounded-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-mono text-base font-semibold">{detail.code.code}</h2>
                <p className="text-sm text-neutral-500">{detail.code.reason}</p>
              </div>
              <button type="button" onClick={() => setDetail(null)} className="rounded p-1 text-neutral-500">
                ✕
              </button>
            </div>

            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
              <div>
                <dt className="text-xs text-neutral-500">{t('codes.value')}</dt>
                <dd className="font-medium">{detail.code.label}</dd>
              </div>
              <div>
                <dt className="text-xs text-neutral-500">{t('codes.mode')}</dt>
                <dd>{detail.code.mode === 'ONE_TIME' ? t('codes.oneTime') : t('codes.standing')}</dd>
              </div>
              <div>
                <dt className="text-xs text-neutral-500">{t('codes.expiry')}</dt>
                <dd className={isExpired(detail.code.expiresAt) ? 'font-medium text-red-700' : ''}>
                  {detail.code.expiresAt
                    ? formatDateLabel(datePart(detail.code.expiresAt), locale)
                    : t('codes.noExpiry')}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-neutral-500">{t('codes.used')}</dt>
                <dd>
                  {detail.code.maxUses === null
                    ? t('codes.usesUnlimited', { used: String(detail.code.usedCount) })
                    : t('codes.usesAllowed', { used: String(detail.code.usedCount), allowed: String(detail.code.maxUses) })}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-neutral-500">{t('codes.createdBy')}</dt>
                <dd>{detail.code.createdByName ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-neutral-500">{t('codes.createdAt')}</dt>
                <dd>{formatDateLabel(datePart(detail.code.createdAt), locale)}</dd>
              </div>
              <div>
                <dt className="text-xs text-neutral-500">{t('codes.status')}</dt>
                <dd>
                  {detail.code.revokedAt
                    ? t('codes.revoked')
                    : isExpired(detail.code.expiresAt)
                      ? t('codes.expired')
                      : detail.code.spent
                        ? t('codes.spent')
                        : t('codes.active')}
                </dd>
              </div>
            </dl>

            <div>
              <h3 className="text-sm font-semibold">{t('codes.redemptions')}</h3>
              {detail.redemptions.length === 0 ? (
                <p className="mt-1 text-sm text-neutral-500">{t('codes.noRedemptions')}</p>
              ) : (
                <ul className="mt-1 divide-y divide-neutral-100 text-sm">
                  {detail.redemptions.map((entry) => (
                    <li key={entry.orderId} className="flex flex-wrap items-baseline justify-between gap-2 py-1.5">
                      <span className="font-medium">
                        {t('codes.orderNumber')} #{entry.orderNumber}
                      </span>
                      <span className="text-xs text-neutral-500">
                        {formatMoney(entry.appliedMinor, 'EGP')} / {formatMoney(entry.orderTotalMinor, 'EGP')}
                        {entry.redeemedBy ? ` · ${entry.redeemedBy}` : ''} ·{' '}
                        {formatDateLabel(datePart(entry.redeemedAt), locale)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-neutral-100 pt-2">
              {detail.code.revokedAt ? null : (
                <button
                  type="button"
                  disabled={busy || detailBusy}
                  onClick={() => void revoke(detail.code.id)}
                  className="rounded-lg border border-neutral-300 px-3 py-2 text-sm disabled:opacity-50"
                >
                  {t('codes.revoke')}
                </button>
              )}
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="rounded-lg bg-neutral-900 px-3 py-2 text-sm font-medium text-white"
              >
                {t('codes.close')}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
