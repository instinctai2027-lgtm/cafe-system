import { requirePagePermission } from '@/server/auth/page';
import { getDb } from '@/db';
import { listBranchesForActor } from '@/server/services/branches';
import { listOrdersForActor } from '@/server/services/orders-read';
import { getOpenShift } from '@/server/services/shifts';
import { CashierScreen } from './cashier-screen';

export const dynamic = 'force-dynamic';

export default async function CashierPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const actor = await requirePagePermission('order:pay');
  const db = getDb();
  const branches = await listBranchesForActor(db, actor);
  const params = await searchParams;
  const branch = branches.find((entry) => entry.id === params.branch) ?? branches[0];

  if (!branch) {
    return <p className="text-sm text-neutral-500">No branch is assigned to this account yet.</p>;
  }

  const [orders, onlineOrders, shift] = await Promise.all([
    listOrdersForActor(db, {
      actor,
      query: { branchId: branch.id, statuses: ['SUBMITTED', 'IN_PREP', 'READY', 'SERVED'], limit: 50 },
    }),
    // The orders customers placed on the website, kept in their own section so a
    // cashier can find the one somebody is standing at the counter about.
    listOrdersForActor(db, {
      actor,
      query: {
        branchId: branch.id,
        source: 'WEBSITE',
        statuses: ['SUBMITTED', 'IN_PREP', 'READY', 'SERVED'],
        limit: 20,
      },
    }),
    getOpenShift(db, { actor, branchId: branch.id }),
  ]);

  return (
    <CashierScreen
      branches={branches}
      branchId={branch.id}
      currency={branch.currency}
      receiptHeader={branch.receiptHeader ?? branch.name}
      receiptFooter={branch.receiptFooter}
      initialOrders={orders.orders}
      onlineOrders={onlineOrders.orders}
      initialShift={shift ? { id: shift.id, openingFloatMinor: shift.openingFloatMinor, openedAt: shift.openedAt.toISOString() } : null}
    />
  );
}
