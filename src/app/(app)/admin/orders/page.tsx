import { can } from '@/server/auth/actor';
import { getDb } from '@/db';
import { requirePagePermission } from '@/server/auth/page';
import { listBranchesForActor } from '@/server/services/branches';
import { getAdminOrderDetail, listAdminOrders } from '@/server/services/admin-orders';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { OrdersAdmin, type OrderRow, type OrderDetail } from './orders-admin';

export const dynamic = 'force-dynamic';

const STATUSES = ['DRAFT', 'SUBMITTED', 'IN_PREP', 'READY', 'SERVED', 'PAID', 'CANCELLED', 'VOID'] as const;

/**
 * The orders register.
 *
 * A manager's view of the day: what was sold, what was cancelled, what was paid
 * and what came back. The filters are in the address bar, so a view can be sent to
 * somebody else or kept in a bookmark, and the page never invents a number - every
 * figure is a sum over the rows underneath it.
 */
export default async function OrdersPage({
  searchParams,
}: {
  searchParams: Promise<{
    branch?: string;
    from?: string;
    to?: string;
    status?: string;
    q?: string;
    order?: string;
  }>;
}) {
  const actor = await requirePagePermission('order:read');
  const db = getDb();
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const params = await searchParams;

  const branches = await listBranchesForActor(db, actor);
  const branch = branches.find((entry) => entry.id === params.branch) ?? branches[0];
  if (!branch) return <p className="text-sm text-neutral-500">{t('common.noBranch')}</p>;

  const status = STATUSES.includes(params.status as (typeof STATUSES)[number]) ? params.status : undefined;
  const { rows, totals } = await listAdminOrders(db, {
    actor,
    filters: {
      branchId: branch.id,
      ...(params.from ? { from: params.from } : {}),
      ...(params.to ? { to: params.to } : {}),
      ...(status ? { status } : {}),
      ...(params.q ? { search: params.q } : {}),
    },
  });

  const detail: OrderDetail | null = params.order
    ? await getAdminOrderDetail(db, { actor, orderId: params.order }).then((result) => ({
        order: result.order,
        items: result.items,
        payments: result.paymentRows,
      }))
    : null;

  const orderRows: OrderRow[] = rows.map((row) => ({
    id: row.id,
    orderNumber: row.orderNumber,
    status: row.status,
    source: row.source,
    serviceType: row.serviceType,
    totalMinor: row.totalMinor,
    paidMinor: row.paidMinor,
    refundedMinor: row.refundedMinor,
    customerName: row.customerName,
    customerPhone: row.customerPhone,
    itemCount: row.itemCount,
    createdAt: row.createdAt,
  }));

  return (
    <OrdersAdmin
      branches={branches.map((entry) => ({ id: entry.id, name: entry.name }))}
      branchId={branch.id}
      currency={branch.currency}
      rows={orderRows}
      totals={totals}
      detail={detail}
      filters={{
        from: params.from ?? '',
        to: params.to ?? '',
        status: status ?? '',
        q: params.q ?? '',
      }}
      canRefund={can(actor, 'order:refund', branch.id)}
    />
  );
}
