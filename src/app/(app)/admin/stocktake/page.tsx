import { getDb } from '@/db';
import { requirePagePermission } from '@/server/auth/page';
import { listBranchesForActor } from '@/server/services/branches';
import { getStocktake, listStocktakes } from '@/server/services/stocktake';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { StocktakeScreen } from './stocktake-screen';

export const dynamic = 'force-dynamic';

/**
 * Counting the shelf.
 *
 * The books' number is written down when the count starts, so a sale during the count
 * cannot quietly change what is being compared. Closing settles only the items somebody
 * counted: a blank line means "not counted", never "none left".
 */
export default async function StocktakePage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const actor = await requirePagePermission('inventory:adjust');
  const db = getDb();
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const params = await searchParams;

  const branches = await listBranchesForActor(db, actor);
  const branch = branches.find((entry) => entry.id === params.branch) ?? branches[0];
  if (!branch) return <p className="text-sm text-neutral-500">{t('common.noBranch')}</p>;

  const [open, history] = await Promise.all([
    getStocktake(db, { actor, branchId: branch.id }),
    listStocktakes(db, { actor, branchId: branch.id }),
  ]);

  return (
    <StocktakeScreen
      branches={branches.map((entry) => ({ id: entry.id, name: entry.name }))}
      branchId={branch.id}
      open={open && open.status === 'OPEN' ? open : null}
      history={history}
    />
  );
}
