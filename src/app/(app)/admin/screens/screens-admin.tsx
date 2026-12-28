'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { apiFetch } from '@/lib/ui/api';
import { errorMessage } from '@/lib/ui/error-message';
import { copyText, selectText } from '@/lib/ui/clipboard';
import { useI18n } from '@/lib/i18n/client';

interface Entry {
  kind: 'display' | 'table' | 'kiosk' | 'shop';
  id: string;
  /** Which branch this code belongs to, so printing can be scoped to it. */
  branchId?: string;
  label: string;
  detail: string;
  url: string;
  qr: string;
}

interface BranchScreens {
  branchId: string;
  branchName: string;
  shop: Entry;
  pickup: Entry | null;
  displays: Entry[];
  tables: Entry[];
}

/**
 * The screens and codes page.
 *
 * Every link is generated here, copied from here and rotated here, so nobody has
 * to touch the database to give a cashier their screen or to cut off a code that
 * leaked. Rotating is per entry and immediate.
 */
export function ScreensAdmin({ site, branches }: { site: Entry; branches: BranchScreens[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const copy = async (url: string, element?: Element | null) => {
    const result = await copyText(url);
    if (result === 'manual') {
      // Every copy path was refused: select the address and say what to press.
      selectText(element ?? null);
      setError(null);
      setNotice(t('screens.copyManual'));
      setTimeout(() => setNotice(null), 6000);
      return;
    }
    setError(null);
    setNotice(t('screens.copied'));
    setTimeout(() => setNotice(null), 2000);
  };

  const rotate = (entry: Entry) =>
    startTransition(async () => {
      try {
        await apiFetch('/api/admin/screens/rotate', {
          method: 'POST',
          body: JSON.stringify({ kind: entry.kind, id: entry.id }),
        });
        setNotice(t('screens.rotated', { name: entry.label }));
        router.refresh();
      } catch (caught) {
        setError(errorMessage(caught, t, 'screens.rotateFailed'));
      }
    });

  const card = (entry: Entry) => (
    <li key={`${entry.kind}-${entry.id}`} className="flex items-start gap-3 rounded-xl border border-neutral-200 bg-white p-3">
      <span
        aria-hidden="true"
        className="h-20 w-20 shrink-0 [&>svg]:h-full [&>svg]:w-full"
        dangerouslySetInnerHTML={{ __html: entry.qr }}
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="text-sm font-semibold">{entry.label}</span>
        {entry.detail ? <span className="text-xs text-neutral-500">{entry.detail}</span> : null}
        <code
          dir="ltr"
          onClick={(event) => selectText(event.currentTarget)}
          title={entry.url}
          className="block select-all break-all rounded bg-neutral-50 px-2 py-1 text-[11px] text-neutral-600"
        >
          {entry.url}
        </code>
        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            onClick={(event) => void copy(entry.url, event.currentTarget.parentElement?.parentElement?.querySelector('code') ?? null)}
            className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-medium"
          >
            {t('screens.copy')}
          </button>
          {entry.kind === 'table' ? (
            <Link
              href={`/print/tables?branch=${entry.branchId}&table=${entry.id}`}
              target="_blank"
              className="rounded-lg border border-neutral-300 px-3 py-1.5 text-xs font-medium"
            >
              {t('screens.printOne')}
            </Link>
          ) : null}
          {entry.kind === 'shop' ? null : (
            <button
              type="button"
              disabled={pending}
              onClick={() => rotate(entry)}
              className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 disabled:opacity-50"
            >
              {t('screens.rotate')}
            </button>
          )}
        </div>
      </div>
    </li>
  );

  return (
    <div className="flex flex-col gap-4">
      {notice ? <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</p> : null}
      {error ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}

      <section className="flex flex-col gap-2 rounded-2xl border border-neutral-200 p-3">
        <h2 className="text-base font-semibold">{t('screens.site')}</h2>
        <ul className="grid gap-2 lg:grid-cols-2">{card(site)}</ul>
      </section>

      {branches.map((branch) => (
        <section key={branch.branchId} className="flex flex-col gap-3 rounded-2xl border border-neutral-200 p-3">
          <h2 className="text-base font-semibold">{branch.branchName}</h2>

          <div className="flex flex-col gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{t('screens.site')}</h3>
            <ul className="grid gap-2 lg:grid-cols-2">{card(branch.shop)}</ul>
          </div>

          <div className="flex flex-col gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{t('screens.displays')}</h3>
            {branch.displays.length === 0 ? (
              <p className="text-xs text-neutral-400">{t('screens.noDisplays')}</p>
            ) : (
              <ul className="grid gap-2 lg:grid-cols-2">{branch.displays.map(card)}</ul>
            )}
          </div>

          {branch.pickup ? (
            <div className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{t('screens.pickup')}</h3>
              <ul className="grid gap-2 lg:grid-cols-2">{card(branch.pickup)}</ul>
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{t('screens.tables')}</h3>
              {branch.tables.length > 0 ? (
                <Link
                  href={`/print/tables?branch=${branch.branchId}`}
                  target="_blank"
                  className="rounded-lg border border-neutral-900 bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white"
                >
                  {t('screens.printTables')}
                </Link>
              ) : null}
            </div>
            <ul className="grid gap-2 lg:grid-cols-2">
              {branch.tables.map((entry) => card({ ...entry, branchId: branch.branchId }))}
            </ul>
          </div>
        </section>
      ))}
    </div>
  );
}
