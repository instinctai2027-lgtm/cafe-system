import Link from 'next/link';

import { getDb } from '@/db';
import { requirePagePermission } from '@/server/auth/page';
import { listModifierGroups } from '@/server/services/modifier-admin';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { ModifiersAdmin } from './modifiers-admin-screen';

export const dynamic = 'force-dynamic';

/**
 * The choices an item can carry: size, sugar, milk, extras.
 *
 * One screen for the whole cafe, because a group belongs to the cafe and is then
 * attached to the items that offer it - the same "Size" group serves every drink.
 */
export default async function ModifiersPage() {
  const actor = await requirePagePermission('menu:manage');
  const db = getDb();
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const groups = await listModifierGroups(db, { actor });

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('modifiers.title')}</h1>
          <p className="text-sm text-neutral-500">{t('modifiers.subtitle')}</p>
        </div>
        <Link href="/admin/menu" className="rounded-md border border-neutral-300 px-2.5 py-1.5 text-xs font-medium">
          {t('menu.title')}
        </Link>
      </header>

      <ModifiersAdmin groups={groups} />
    </div>
  );
}
