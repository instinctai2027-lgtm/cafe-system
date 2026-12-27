import { getDb } from '@/db';
import { requirePagePermission } from '@/server/auth/page';
import { listBranchesForActor } from '@/server/services/branches';
import { listRecipeBook } from '@/server/services/recipe-admin';
import { listInventory } from '@/server/services/inventory-admin';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { RecipesScreen } from './recipes-screen';

export const dynamic = 'force-dynamic';

/**
 * The recipe book.
 *
 * Every menu item next to the ingredients it takes off the shelf. This is the link
 * between selling and stock: with a recipe the count means something, without one the
 * till sells and the shelf never moves.
 */
export default async function RecipesPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const actor = await requirePagePermission('menu:manage');
  const db = getDb();
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const params = await searchParams;

  const branches = await listBranchesForActor(db, actor);
  const branch = branches.find((entry) => entry.id === params.branch) ?? branches[0];
  if (!branch) return <p className="text-sm text-neutral-500">{t('common.noBranch')}</p>;

  const [book, items] = await Promise.all([
    listRecipeBook(db, { actor }),
    listInventory(db, { tenantId: actor.tenantId ?? '', branchId: branch.id }),
  ]);

  return (
    <RecipesScreen
      branches={branches.map((entry) => ({ id: entry.id, name: entry.name }))}
      branchId={branch.id}
      products={book}
      items={items.map((item) => ({ id: item.id, name: item.name, unit: item.unit }))}
      withRecipes={book.filter((product) => product.lines.length > 0).length}
      total={book.length}
    />
  );
}
