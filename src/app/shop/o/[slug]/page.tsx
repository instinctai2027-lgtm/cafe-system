import Link from 'next/link';
import { notFound } from 'next/navigation';

import { getDb } from '@/db';
import { getOrganizationBySlug, listPublicBranches } from '@/server/services/public-site';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';

export const dynamic = 'force-dynamic';

/**
 * The cafe's front door: the organisation, then the choice of branch.
 *
 * The organisation is in the address, so this page can only ever show the
 * branches of the cafe whose link was followed. Choosing a branch is the default
 * path - a customer arriving from a shared link has not scanned a table yet - and
 * every choice leads to that branch's own page, which resolves its organisation
 * from the branch itself.
 */
export default async function ShopOrganizationPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
    translate(locale, key, values);
  const db = getDb();

  const organization = await getOrganizationBySlug(db, slug);
  if (!organization) notFound();

  const branches = await listPublicBranches(db, organization.id);
  const openBranches = branches.filter((branch) => branch.isActive);

  return (
    <main className="mx-auto flex max-w-md flex-col gap-5 px-5 py-10">
      <header className="flex flex-col gap-1 text-center">
        <h1 className="text-2xl font-semibold">{organization.name}</h1>
        <p className="text-sm text-neutral-500">{t('shop.chooseBranch')}</p>
      </header>

      {openBranches.length === 0 ? (
        <p className="rounded-xl border border-neutral-200 bg-white p-4 text-center text-sm text-neutral-600">
          {t('shop.noBranches')}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {openBranches.map((branch) => (
            <li key={branch.id}>
              <Link
                href={`/shop/${branch.id}`}
                className="flex flex-col gap-0.5 rounded-xl border border-neutral-200 bg-white px-4 py-3 hover:border-neutral-300"
              >
                <span className="text-base font-medium">{branch.name}</span>
                {branch.address ? (
                  <span className="text-xs text-neutral-500">{branch.address}</span>
                ) : null}
              </Link>
            </li>
          ))}
        </ul>
      )}

      {branches.length > openBranches.length ? (
        <p className="text-center text-xs text-neutral-400">
          {t('shop.closedBranchNote', { count: branches.length - openBranches.length })}
        </p>
      ) : null}
    </main>
  );
}
