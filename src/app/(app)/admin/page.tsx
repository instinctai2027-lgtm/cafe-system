import { requirePagePermission } from '@/server/auth/page';
import { getDb } from '@/db';
import { listBranchesForActor } from '@/server/services/branches';
import { getBranchMenu } from '@/server/services/menu';
import { listInventory } from '@/server/services/inventory-admin';
import { listAuditLog } from '@/server/services/audit-read';
import { AdminScreen } from './admin-screen';

export const dynamic = 'force-dynamic';

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const actor = await requirePagePermission('menu:manage');
  const db = getDb();
  const branches = await listBranchesForActor(db, actor);
  const params = await searchParams;
  const branch = branches.find((entry) => entry.id === params.branch) ?? branches[0];

  if (!branch || !actor.tenantId) {
    return <p className="text-sm text-neutral-500">No branch is assigned to this account yet.</p>;
  }

  const [menu, inventory, audit] = await Promise.all([
    getBranchMenu(db, { tenantId: actor.tenantId, branchId: branch.id }),
    listInventory(db, { tenantId: actor.tenantId, branchId: branch.id }),
    listAuditLog(db, { actor, branchId: branch.id, limit: 30 }),
  ]);

  return (
    <AdminScreen
      branches={branches}
      branchId={branch.id}
      currency={branch.currency}
      products={menu.categories.flatMap((category) =>
        category.products.map((product) => ({
          id: product.id,
          name: product.name,
          category: category.name,
          priceMinor: product.priceMinor,
          is86: product.is86,
          isAvailable: product.isAvailable,
        })),
      )}
      inventory={inventory}
      audit={audit.map((entry) => ({
        id: entry.id,
        action: entry.action,
        entityType: entry.entityType,
        createdAt: entry.createdAt,
      }))}
    />
  );
}
