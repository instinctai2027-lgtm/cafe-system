import { getDb } from '@/db';
import { requirePagePermission } from '@/server/auth/page';
import { listBranchesForActor } from '@/server/services/branches';
import { listInventory, listWaste } from '@/server/services/inventory-admin';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { WasteScreen } from './waste-screen';

export const dynamic = 'force-dynamic';

/**
 * What was thrown away, given away, or drunk by the staff.
 *
 * Recorded as stock leaving the shelf, with a reason, because that is what makes the
 * stock count and the cost of goods agree later. The three kinds are counted apart.
 */
export default async function WastePage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; days?: string }>;
}) {
  const actor = await requirePagePermission('inventory:adjust');
  const db = getDb();
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const params = await searchParams;

  const branches = await listBranchesForActor(db, actor);
  const branch = branches.find((entry) => entry.id === params.branch) ?? branches[0];
  if (!branch) return <p className="text-sm text-neutral-500">{t('common.noBranch')}</p>;

  const days = [7, 30, 90].includes(Number(params.days)) ? Number(params.days) : 30;
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  from.setDate(from.getDate() - (days - 1));

  const [items, rows] = await Promise.all([
    listInventory(db, { tenantId: actor.tenantId ?? '', branchId: branch.id }),
    listWaste(db, { actor, branchId: branch.id, from }),
  ]);

  return (
    <WasteScreen
      branches={branches.map((entry) => ({ id: entry.id, name: entry.name }))}
      branchId={branch.id}
      days={days}
      items={items.map((item) => ({ id: item.id, name: item.name, unit: item.unit, quantityMilli: item.quantityMilli }))}
      rows={rows}
    />
  );
}
