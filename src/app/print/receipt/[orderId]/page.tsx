import { getDb } from '@/db';
import { and, eq } from 'drizzle-orm';
import { branches, organizations } from '@/db/schema';
import { requirePagePermission } from '@/server/auth/page';
import { getOrderForActor } from '@/server/services/orders-read';
import { formatMoney } from '@/lib/ui/format';
import { PrintOnLoad } from './print-on-load';

export const dynamic = 'force-dynamic';

/**
 * The customer's receipt, on paper.
 *
 * It is a plain page so the browser's own print dialog is the printer: no print
 * agent is needed for a normal counter, and the same page works on a tablet.
 */
export default async function ReceiptPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const actor = await requirePagePermission('order:read');
  const db = getDb();
  const order = await getOrderForActor(db, { actor, orderId });

  const rows = await db
    .select({ cafeName: organizations.name, branchName: branches.name })
    .from(branches)
    .innerJoin(organizations, eq(organizations.id, branches.tenantId))
    .where(and(eq(branches.id, order.branchId)))
    .limit(1);

  return (
    <main className="mx-auto max-w-sm p-6 text-sm text-black">
      <PrintOnLoad />
      <header className="mb-4 text-center">
        <h1 className="text-lg font-bold">{rows[0]?.cafeName ?? rows[0]?.branchName ?? ''}</h1>
        <p className="text-xs text-neutral-600">{rows[0]?.branchName ?? ''}</p>
        <p className="mt-2 text-xs">
          #{order.orderNumber} · {new Date(order.placedAt ?? Date.now()).toLocaleString('en-GB')}
        </p>
      </header>

      <ul className="mb-3 flex flex-col gap-1 border-y border-dashed border-neutral-400 py-2">
        {order.items.map((item) => (
          <li key={item.id} className="flex justify-between gap-2">
            <span>
              {item.quantity} × {item.productName}
            </span>
            <span>{formatMoney(item.lineTotalMinor, order.currency)}</span>
          </li>
        ))}
      </ul>

      <div className="flex flex-col gap-1">
        <Row label="المجموع" value={formatMoney(order.subtotalMinor, order.currency)} />
        {order.discountMinor > 0 ? (
          <Row label="الخصم" value={`− ${formatMoney(order.discountMinor, order.currency)}`} />
        ) : null}
        {order.taxMinor > 0 ? <Row label="الضريبة" value={formatMoney(order.taxMinor, order.currency)} /> : null}
        {order.serviceChargeMinor > 0 ? (
          <Row label="الخدمة" value={formatMoney(order.serviceChargeMinor, order.currency)} />
        ) : null}
        <div className="mt-1 flex justify-between border-t border-neutral-400 pt-1 text-base font-bold">
          <span>الإجمالي</span>
          <span>{formatMoney(order.totalMinor, order.currency)}</span>
        </div>
      </div>

      <footer className="mt-6 text-center text-xs text-neutral-600">
        <p>شكرًا لزيارتك</p>
      </footer>
    </main>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}
