import Link from 'next/link';
import { and, asc, eq } from 'drizzle-orm';

import { getDb } from '@/db';
import { branches, categories, products } from '@/db/schema';
import { requirePagePermission } from '@/server/auth/page';
import { resolveTenantScope } from '@/server/auth/actor';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { listModifierGroups, productModifierPriceMap } from '@/server/services/modifier-admin';
import { MenuAdmin, type MenuSection } from './menu-admin-screen';

export const dynamic = 'force-dynamic';

/**
 * The menu itself: sections and the items in them.
 *
 * This is where a new cafe writes what it sells. The till, the shop and the
 * customer screens all read these rows, so nothing has to be entered twice.
 */
export default async function MenuPage() {
  const actor = await requirePagePermission('menu:manage');
  const db = getDb();
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const tenantId = resolveTenantScope(actor, actor.tenantId);

  const [sectionRows, productRows, branchRows] = await Promise.all([
    db
      .select()
      .from(categories)
      .where(eq(categories.tenantId, tenantId))
      .orderBy(asc(categories.sortOrder), asc(categories.name)),
    db
      .select()
      .from(products)
      .where(and(eq(products.tenantId, tenantId)))
      .orderBy(asc(products.sortOrder), asc(products.name)),
    db.select({ currency: branches.currency }).from(branches).where(eq(branches.tenantId, tenantId)).limit(1),
  ]);

  const groups = await listModifierGroups(db, { actor });
  const priceOverrides = await productModifierPriceMap(db, { actor });
  const choiceGroups = groups.map((group) => ({
    id: group.id,
    name: group.nameAr || group.name,
    productIds: group.productIds,
    options: group.modifiers.map((option) => ({
      id: option.id,
      name: option.nameAr || option.name,
      priceDeltaMinor: option.priceDeltaMinor,
    })),
  }));

  const sections: MenuSection[] = sectionRows.map((section) => ({
    id: section.id,
    name: section.name,
    nameAr: section.nameAr,
    isActive: section.isActive,
    products: productRows
      .filter((product) => product.categoryId === section.id)
      .map((product) => ({
        id: product.id,
        name: product.name,
        nameAr: product.nameAr,
        priceMinor: product.basePriceMinor,
        station: product.station,
        isActive: product.isActive,
      })),
  }));

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('menu.title')}</h1>
          <p className="text-sm text-neutral-500">{t('menu.subtitle')}</p>
        </div>
        <div className="flex gap-2">
          <Link href="/admin" className="rounded-md border border-neutral-300 px-2.5 py-1.5 text-xs font-medium">
            {t('admin.title')}
          </Link>
          <Link href="/admin/menu/modifiers" className="rounded-md border border-neutral-300 px-2.5 py-1.5 text-xs font-medium">
            {t('modifiers.title')}
          </Link>
          <Link href="/admin/branches" className="rounded-md border border-neutral-300 px-2.5 py-1.5 text-xs font-medium">
            {t('branches.title')}
          </Link>
        </div>
      </header>

      <MenuAdmin
        sections={sections}
        currency={branchRows[0]?.currency ?? 'EGP'}
        choiceGroups={choiceGroups}
        priceOverrides={priceOverrides}
      />
    </div>
  );
}
