import { getDb } from '@/db';
import { requirePagePermission } from '@/server/auth/page';
import { listBranchesForActor } from '@/server/services/branches';
import { listInventory, listInventoryLedger } from '@/server/services/inventory-admin';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { InventoryScreen } from './inventory-screen';

export const dynamic = 'force-dynamic';

/**
 * Stock, with the history that explains it.
 *
 * The number of units on the shelf is only useful next to the rows that produced
 * it, so each item opens its own movements: what a sale consumed, what a delivery
 * added, what somebody wrote off. Low stock is called out because that is the
 * question this screen exists to answer before service starts.
 */
export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const actor = await requirePagePermission('inventory:read');
  const db = getDb();
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const params = await searchParams;

  const branches = await listBranchesForActor(db, actor);
  const branch = branches.find((entry) => entry.id === params.branch) ?? branches[0];
  if (!branch) return <p className="text-sm text-neutral-500">{t('common.noBranch')}</p>;

  const items = await listInventory(db, { tenantId: actor.tenantId ?? '', branchId: branch.id });
  const ledger = await listInventoryLedger(db, { actor, branchId: branch.id, limit: 100 }).catch(() => []);

  return (
    <InventoryScreen
      branches={branches.map((entry) => ({ id: entry.id, name: entry.name }))}
      branchId={branch.id}
      items={items.map((item) => ({
        id: item.id,
        name: item.name,
        sku: item.sku,
        unit: item.unit,
        quantityMilli: item.quantityMilli,
        lowStockThresholdMilli: item.lowStockThresholdMilli,
        isLow: item.isLow,
      }))}
      ledger={ledger.map((row) => ({
        id: row.id,
        deltaMilli: row.deltaMilli,
        balanceAfterMilli: row.balanceAfterMilli,
        reason: row.reason,
        note: row.note,
        createdAt: row.createdAt,
      }))}
    />
  );
}
