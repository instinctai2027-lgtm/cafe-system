import { requirePagePermission } from '@/server/auth/page';
import { can } from '@/server/auth/actor';
import { getDb } from '@/db';
import { listBranchesForActor } from '@/server/services/branches';
import { getBranchMenu } from '@/server/services/menu';
import { listOrdersForActor } from '@/server/services/orders-read';
import { getOpenShift } from '@/server/services/shifts';
import { PosScreen, type PosOrderLine } from './pos-screen';

export const dynamic = 'force-dynamic';

/**
 * The till: the menu, the customer and the payment on one screen.
 *
 * Everything the screen needs to price a sale is read here, so the counter opens
 * on a menu rather than on a list of orders to pick from.
 */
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

  if (!branch || !actor.tenantId) {
    return <p className="text-sm text-neutral-500">No branch is assigned to this account yet.</p>;
  }

  const [menu, orders, onlineOrders, shift] = await Promise.all([
    getBranchMenu(db, { tenantId: actor.tenantId, branchId: branch.id }),
    listOrdersForActor(db, {
      actor,
      query: { branchId: branch.id, statuses: ['SUBMITTED', 'IN_PREP', 'READY', 'SERVED'], limit: 50 },
    }),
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

  const lines: PosOrderLine[] = [...orders.orders, ...onlineOrders.orders].map((order) => ({
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    totalMinor: order.totalMinor,
    currency: order.currency,
    placedAt: order.placedAt ?? '',
    customerName: order.customerName ?? null,
  }));

  return (
    <PosScreen
      branches={branches.map((entry) => ({ id: entry.id, name: entry.name }))}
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
      initialOrders={lines}
      onlineOrders={lines.filter((line) => onlineOrders.orders.some((order) => order.id === line.id))}
      shiftId={shift?.id ?? null}
      canDiscount={can(actor, 'order:discount', branch.id)}
      canSeeDrawerTotals={can(actor, 'report:read', branch.id)}
      pointValueMinor={branch.loyaltyPointValueMinor}
      maxRedeemBp={branch.loyaltyMaxRedeemBp}
    />
  );
}
