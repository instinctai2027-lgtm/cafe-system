import Link from 'next/link';

import { getDb } from '@/db';
import { listPublicCafes } from '@/server/services/public-site';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';

export const dynamic = 'force-dynamic';

/**
 * The customer site's front door.
 *
 * Anyone can land here - from a shared link, from a search, from typing the
 * address - so it lists the cafes and their open branches and lets the visitor
 * walk in. Scanning a table code is the shortcut, not the entry requirement: it
 * goes straight to the branch and the table, and this page is what a customer
 * without a code uses instead.
 */
export default async function ShopHomePage() {
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
    translate(locale, key, values);
  const cafes = await listPublicCafes(getDb());
  const openTotal = cafes.reduce((sum, cafe) => sum + cafe.branches.filter((b) => b.isActive).length, 0);

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 py-6 sm:px-6 sm:py-10">
      <section className="overflow-hidden rounded-3xl bg-neutral-900 text-white">
        <div className="flex flex-col gap-3 px-6 py-8 sm:px-8 sm:py-10">
          <span className="w-fit rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-white/80">
            {t('shop.badge')}
          </span>
          <h1 className="text-3xl font-semibold leading-tight sm:text-4xl">{t('shop.heroTitle')}</h1>
          <p className="max-w-md text-sm leading-relaxed text-white/70">{t('shop.heroBody')}</p>
        </div>
        <div className="flex items-center gap-2 border-t border-white/10 px-6 py-3 text-xs text-white/60 sm:px-8">
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="h-4 w-4">
            <rect x="3" y="3" width="7" height="7" rx="1.5" />
            <rect x="14" y="3" width="7" height="7" rx="1.5" />
            <rect x="3" y="14" width="7" height="7" rx="1.5" />
            <path d="M14 14h3v3h-3zM20 14v3M14 20h6" />
          </svg>
          <span>{t('shop.tableHint')}</span>
        </div>
      </section>

      {openTotal === 0 ? (
        <p className="rounded-2xl border border-neutral-200 bg-white p-6 text-center text-sm text-neutral-600">
          {t('shop.noBranches')}
        </p>
      ) : (
        cafes.map((cafe) => {
          const open = cafe.branches.filter((branch) => branch.isActive);
          if (open.length === 0) return null;
          return (
            <section key={cafe.id} className="flex flex-col gap-3">
              <div className="flex items-baseline justify-between gap-3">
                <h2 className="text-lg font-semibold">{cafe.name}</h2>
                <Link href={`/shop/o/${cafe.slug}`} className="text-xs text-neutral-500 underline">
                  {t('shop.allBranches')}
                </Link>
              </div>
              <ul className="grid gap-3 sm:grid-cols-2">
                {open.map((branch) => (
                  <li key={branch.id}>
                    <Link
                      href={`/shop/${branch.id}`}
                      className="flex h-full flex-col justify-between gap-3 rounded-2xl border border-neutral-200 bg-white p-4 transition-colors hover:border-neutral-300 active:bg-neutral-50"
                    >
                      <span className="flex flex-col gap-1">
                        <span className="text-base font-semibold">{branch.name}</span>
                        {branch.address ? (
                          <span className="text-xs text-neutral-500">{branch.address}</span>
                        ) : null}
                      </span>
                      <span className="flex items-center justify-between text-sm font-medium text-neutral-700">
                        {t('shop.viewMenu')}
                        <span aria-hidden="true" className="text-neutral-400">
                          ←
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          );
        })
      )}
    </main>
  );
}
