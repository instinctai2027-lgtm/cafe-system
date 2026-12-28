import Link from 'next/link';
import { redirect } from 'next/navigation';

import { getPageActor } from '@/server/auth/page';
import { listOrganizations } from '@/server/auth/platform-scope';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';

export const dynamic = 'force-dynamic';

/**
 * Which organisation is this platform administrator working on?
 *
 * The account belongs to no organisation by design, so this is the one question
 * every tenant screen needs answered first. Picking one sets a cookie scoped to
 * this account; a tenant user never sees this page and cannot use it.
 */
export default async function SelectOrganizationPage() {
  const actor = await getPageActor();
  if (!actor) redirect('/login');
  if (!actor.isPlatformAdmin) redirect('/');
  if (actor.tenantId) redirect('/admin');

  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const organizations = await listOrganizations();

  return (
    <main className="mx-auto flex max-w-md flex-col gap-5 px-5 py-12">
      <header className="flex flex-col gap-1 text-center">
        <h1 className="text-xl font-semibold">{t('platform.chooseOrg')}</h1>
        <p className="text-sm text-neutral-500">{t('platform.chooseOrgBody')}</p>
      </header>

      {organizations.length === 0 ? (
        <p className="rounded-xl border border-neutral-200 bg-white p-4 text-center text-sm text-neutral-600">
          {t('platform.noOrgs')}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {organizations.map((organization) => (
            <li key={organization.id}>
              <Link
                href={`/api/admin/scope?org=${organization.id}`}
                className="flex items-center justify-between rounded-xl border border-neutral-200 bg-white px-4 py-3 hover:border-neutral-300"
              >
                <span className="text-base font-medium">{organization.name}</span>
                <span className="text-xs text-neutral-400" dir="ltr">
                  {organization.slug}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
