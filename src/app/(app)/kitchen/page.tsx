import { requirePagePermission } from '@/server/auth/page';
import { getDb } from '@/db';
import { listBranchesForActor } from '@/server/services/branches';
import { KitchenBoard } from './kitchen-board';

export const dynamic = 'force-dynamic';

export default async function KitchenPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; station?: string }>;
}) {
  const actor = await requirePagePermission('kitchen:read');
  const db = getDb();
  const branches = await listBranchesForActor(db, actor);
  const params = await searchParams;
  const branch = branches.find((entry) => entry.id === params.branch) ?? branches[0];

  if (!branch) {
    return <p className="text-sm text-neutral-500">No branch is assigned to this account yet.</p>;
  }

  const station = params.station === 'BAR' ? 'BAR' : params.station === 'BAKERY' ? 'BAKERY' : 'KITCHEN';

  return <KitchenBoard branches={branches} branchId={branch.id} station={station} currency={branch.currency} />;
}
