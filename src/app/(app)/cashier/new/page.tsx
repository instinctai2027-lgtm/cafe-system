import { requirePagePermission } from '@/server/auth/page';
import { getDb } from '@/db';
import { listBranchesForActor } from '@/server/services/branches';
import { getBranchMenu } from '@/server/services/menu';
import { PosNewOrder } from './pos-new-order';

export const dynamic = 'force-dynamic';

export default async function CashierNewOrderPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const actor = await requirePagePermission('order:create');
  const db = getDb();
  const branches = await listBranchesForActor(db, actor);
  const requested = (await searchParams).branch;
  const branch = branches.find((entry) => entry.id === requested) ?? branches[0];

  if (!branch || !actor.tenantId) {
    return <p className="text-sm text-neutral-500">No branch is assigned to this account yet.</p>;
  }

  const menu = await getBranchMenu(db, { tenantId: actor.tenantId, branchId: branch.id });

  return (
    <PosNewOrder
      branchId={branch.id}
      currency={branch.currency}
      taxRateBp={branch.taxRateBp}
      serviceChargeBp={branch.serviceChargeBp}
      categories={menu.categories.map((category) => ({
        id: category.id,
        name: category.name,
        nameAr: category.nameAr,
        products: category.products.map((product) => ({
          id: product.id,
          name: product.name,
          nameAr: product.nameAr,
          priceMinor: product.priceMinor,
          isAvailable: product.isAvailable,
          is86: product.is86,
          imageUrl: product.imageUrl,
          station: product.station,
          modifierGroups: product.modifierGroups.map((group) => ({
            id: group.id,
            name: group.name,
            isRequired: group.isRequired,
            minSelect: group.minSelect,
            maxSelect: group.maxSelect,
            modifiers: group.modifiers.map((modifier) => ({
              id: modifier.id,
              name: modifier.name,
              priceDeltaMinor: modifier.priceDeltaMinor,
              isDefault: modifier.isDefault,
            })),
          })),
        })),
      }))}
    />
  );
}
