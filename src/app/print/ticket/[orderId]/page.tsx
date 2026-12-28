import { and, eq } from 'drizzle-orm';
import { headers } from 'next/headers';

import { getDb } from '@/db';
import { branches, diningTables, orderItems, orders } from '@/db/schema';
import { requirePagePermission } from '@/server/auth/page';
import { OrderBarcode } from '@/components/order-barcode';
import { PrintOnLoad } from '@/app/print/receipt/[orderId]/print-on-load';

export const dynamic = 'force-dynamic';

/**
 * The kitchen's and the bar's paper ticket.
 *
 * One station per ticket: a barista does not need to read the kitchen's list to
 * find their two drinks. The barcode at the top is the order number, so the
 * station's screen can be told which order is in hand by scanning the paper
 * instead of hunting for it in a column.
 */
export default async function StationTicketPage({
  params,
  searchParams,
}: {
  params: Promise<{ orderId: string }>;
  searchParams: Promise<{ station?: string }>;
}) {
  const { orderId } = await params;
  const stationParam = (await searchParams).station;
  const station = stationParam === 'BAR' ? 'BAR' : 'KITCHEN';
  await requirePagePermission('kitchen:read');

  const db = getDb();
  const rows = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  const order = rows[0];
  if (!order) return <p className="p-4 text-sm">Order not found.</p>;

  const [branchRows, items, tableRows] = await Promise.all([
    db
      .select({ name: branches.name, currency: branches.currency })
      .from(branches)
      .where(and(eq(branches.id, order.branchId), eq(branches.tenantId, order.tenantId)))
      .limit(1),
    db
      .select()
      .from(orderItems)
      .where(and(eq(orderItems.tenantId, order.tenantId), eq(orderItems.orderId, order.id)))
      .orderBy(orderItems.createdAt),
    order.tableId
      ? db.select({ tableNumber: diningTables.tableNumber }).from(diningTables).where(eq(diningTables.id, order.tableId)).limit(1)
      : Promise.resolve([]),
  ]);

  const branch = branchRows[0];
  const table = tableRows[0];
  const placedAt = new Date(order.placedAt ?? order.createdAt);
  const time = `${String(placedAt.getHours()).padStart(2, '0')}:${String(placedAt.getMinutes()).padStart(2, '0')}`;
  const stationItems = items.filter((item) => item.station === station || item.station === 'NONE');

  const hostRows = await headers();
  const host = hostRows.get('x-forwarded-host') ?? hostRows.get('host') ?? '';
  const proto = hostRows.get('x-forwarded-proto') ?? 'https';
  void host;
  void proto;

  return (
    <main className="mx-auto w-[76mm] bg-white p-[3mm] text-black">
      <PrintOnLoad />
      <style>{`
        .ticket-num { font-variant-numeric: tabular-nums; letter-spacing: .2px; }
        .ticket-frame { border: 1px solid #000; }
        .ticket-hair { border-top: 1px solid #000; opacity: .35; }
        @media print { .ticket { width: 76mm; } }
      `}</style>

      <header className="ticket-frame px-[3mm] pb-[2mm] pt-[3mm] text-center">
        <p className="text-[10px] tracking-[3px]">{station === 'BAR' ? 'BAR' : 'KITCHEN'}</p>
        <p className="mt-[1mm] text-[8px]">{branch?.name ?? ''}</p>
      </header>

      <section className="mt-[3mm] flex flex-col items-center gap-[1mm]">
        <OrderBarcode value={String(order.orderNumber)} height={36} width={1.5} />
        <p className="ticket-num text-[8px] tracking-[2px]">ORDER {order.orderNumber}</p>
      </section>

      <section className="mt-[3mm] flex items-end justify-between gap-3">
        <p className="ticket-num text-[20px] font-semibold leading-none">{order.orderNumber}</p>
        <p className="text-[8px]">
          {time} · {order.serviceType === 'DINE_IN' ? (table?.tableNumber ? `طاولة ${table.tableNumber}` : 'صالة') : 'تيك أواي'}
        </p>
      </section>

      <div className="ticket-hair mt-[2mm]" />

      <ul className="mt-[2mm] flex flex-col gap-[1mm] text-[9px]">
        {stationItems.length === 0 ? (
          <li className="opacity-70">لا يوجد صنف على هذه المحطة.</li>
        ) : null}
        {stationItems.map((item) => (
          <li key={item.id}>
            <div className="flex items-baseline justify-between gap-2">
              <span>
                <span className="ticket-num">{item.quantity}×</span> {item.productNameArSnapshot ?? item.productNameSnapshot}
              </span>
            </div>
            {item.modifiersSnapshot.length > 0 ? (
              <p className="text-[8px] opacity-70">
                {item.modifiersSnapshot.map((modifier) => modifier.name).join(' · ')}
              </p>
            ) : null}
            {item.notes ? <p className="text-[8px] opacity-70">* {item.notes}</p> : null}
          </li>
        ))}
      </ul>

      {order.notes ? (
        <>
          <div className="ticket-hair mt-[2mm]" />
          <p className="mt-[1mm] text-[8px]">* {order.notes}</p>
        </>
      ) : null}

      <div className="ticket-hair mt-[2mm]" />
      <p className="mt-[1mm] text-center text-[7px] tracking-[1px]">{branch?.currency ?? ''}</p>
    </main>
  );
}
