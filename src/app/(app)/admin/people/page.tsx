import Link from 'next/link';
import { requirePagePermission } from '@/server/auth/page';
import { getDb } from '@/db';
import { listUserDirectory } from '@/server/services/users-admin';
import { listBranchesForActor } from '@/server/services/branches';
import { AddPersonForm, PersonControls } from './people-admin';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { roleLabel } from '@/lib/i18n/roles';

export const dynamic = 'force-dynamic';

export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const actor = await requirePagePermission('admin:manage');
  const db = getDb();
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const params = await searchParams;
  const query = params.q?.trim() ?? '';
  const people = await listUserDirectory(db, { actor, query });
  const branches = (await listBranchesForActor(db, actor)).map((branch) => ({ id: branch.id, name: branch.name }));
  // Only an owner may add another owner; the server enforces it too.
  const canCreateOwner =
    actor.isPlatformAdmin || actor.roles.some((role) => role.code === 'OWNER' || role.code === 'SUPER_ADMIN');

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('users.title')}</h1>
          <p className="text-sm text-neutral-500">{t('users.subtitle')}</p>
        </div>
        <Link href="/admin" className="rounded-md border border-neutral-300 px-2.5 py-1.5 text-xs font-medium">
          {t('admin.title')}
        </Link>
      </header>

      <form className="flex items-center gap-2" action="/admin/people">
        <input
          name="q"
          defaultValue={query}
          placeholder={t('users.search')}
          className="w-64 rounded-md border border-neutral-300 px-2.5 py-1.5 text-sm"
        />
        <button type="submit" className="rounded-md border border-neutral-300 px-2.5 py-1.5 text-xs font-medium">
          {t('users.searchAction')}
        </button>
        {query ? (
          <a href="/admin/people" className="text-xs text-neutral-500 underline">
            {t('common.clear')}
          </a>
        ) : null}
      </form>

      <AddPersonForm locale={locale} branches={branches} canCreateOwner={canCreateOwner} />

      <section className="rounded-xl border border-neutral-200 bg-white">
        <ul className="divide-y divide-neutral-100">
          {people.map((person) => (
            <li key={person.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
              <div className="min-w-48 flex-1">
                <p className="text-sm font-medium">{person.fullName}</p>
                <p className="text-xs text-neutral-500" dir="ltr">
                  {person.email}
                </p>
              </div>
              <div className="flex flex-wrap gap-1">
                {person.roles.map((role) => (
                  <span
                    key={`${role.code}-${role.branchName ?? 'all'}`}
                    className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px]"
                  >
                    {roleLabel(role.code, locale)}
                    {role.branchName ? ` · ${role.branchName}` : ` · ${t('users.allBranches')}`}
                  </span>
                ))}
                {person.roles.length === 0 ? <span className="text-xs text-neutral-400">—</span> : null}
              </div>
              <span className="text-xs text-neutral-500">{person.branches.join(' · ') || '—'}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] ${
                  person.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
                }`}
              >
                {person.isActive ? t('users.active') : t('users.inactive')}
              </span>
              {person.isPlatformAdmin ? null : (
                <PersonControls
                  locale={locale}
                  userId={person.id}
                  isActive={person.isActive}
                  branches={branches}
                  currentRole={person.roles[0]?.code ?? 'WAITER'}
                  currentBranchId={person.roles[0]?.branchId ?? person.branchIds[0] ?? ''}
                  canCreateOwner={canCreateOwner}
                  walletNumber={person.walletNumber ?? null}
                  instapayHandle={person.instapayHandle ?? null}
                />
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
