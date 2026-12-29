import { requirePagePermission } from '@/server/auth/page';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { listBranchesForActor } from '@/server/services/branches';
import { getDb } from '@/db';
import { ImportScreen } from './import-screen';

export const dynamic = 'force-dynamic';

/**
 * The menu import, on its own screen.
 *
 * Kept apart from the menu editor on purpose: importing a file is a deliberate
 * act with a preview, not something that happens while somebody is editing a
 * price by hand.
 */
export default async function MenuImportPage() {
  const actor = await requirePagePermission('menu:manage');
  const branches = await listBranchesForActor(getDb(), actor);
  const currency = branches[0]?.currency ?? 'EGP';
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4">
      <h1 className="text-lg font-semibold">{t('menuImport.title')}</h1>
      <ImportScreen currency={currency} />
    </main>
  );
}
