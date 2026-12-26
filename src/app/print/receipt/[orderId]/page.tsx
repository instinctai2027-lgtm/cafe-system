import { getDb } from '@/db';
import { and, desc, eq } from 'drizzle-orm';
import QRCode from 'qrcode';
import { headers } from 'next/headers';
import { branches, diningTables, organizations, payments, users } from '@/db/schema';
import { requirePagePermission } from '@/server/auth/page';
import { getOrderForActor } from '@/server/services/orders-read';
import { PrintOnLoad } from './print-on-load';

export const dynamic = 'force-dynamic';

/**
 * Money on the roll without the currency repeated on every line.
 *
 * A thermal receipt reads better with bare numbers: the currency is stated once,
 * next to the total, instead of six times down the column.
 */
function money(amountMinor: number): string {
  return new Intl.NumberFormat('en-EG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amountMinor / 100);
}

const METHOD_LABEL: Record<string, string> = {
  CASH: 'نقدًا',
  CARD: 'بطاقة',
  WALLET: 'محفظة الكافيه',
  EWALLET: 'محفظة إلكترونية',
  INSTAPAY: 'إنستاباي',
};

/**
 * The customer's receipt, on paper.
 *
 * A thermal printer is the printer, so this is a plain page the browser prints:
 * no print agent, and the same page works on a tablet. It is built for the roll
 * rather than for the screen - one 80 mm column, black on white, and nothing that
 * depends on colour to be read.
 *
 * The order number is the largest thing on the paper on purpose. It is what the
 * barista calls out and what the customer looks for across the counter, so it is
 * sized to be read from a distance, with the total repeated in a solid block
 * underneath for the moment somebody checks the bill.
 */
export default async function ReceiptPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const actor = await requirePagePermission('order:read');
  const db = getDb();
  const order = await getOrderForActor(db, { actor, orderId });

  const contextRows = await db
    .select({ cafeName: organizations.name, branchName: branches.name })
    .from(branches)
    .innerJoin(organizations, eq(organizations.id, branches.tenantId))
    .where(and(eq(branches.id, order.branchId), eq(branches.tenantId, order.tenantId)))
    .limit(1);
  const context = contextRows[0];
  // Read one at a time and only when the id exists: a missing cashier or table is
  // ordinary on a takeaway order, and an empty string is not a uuid to match on.
  const cashierRows = order.createdByUserId
    ? await db.select({ name: users.fullName }).from(users).where(eq(users.id, order.createdByUserId)).limit(1)
    : [];
  const tableRows = order.tableId
    ? await db
        .select({ tableNumber: diningTables.tableNumber, qrToken: diningTables.qrToken })
        .from(diningTables)
        .where(eq(diningTables.id, order.tableId))
        .limit(1)
    : [];
  const table = tableRows[0];

  const paidRows = await db
    .select({ method: payments.method, amountMinor: payments.amountMinor })
    .from(payments)
    .where(and(eq(payments.orderId, order.id), eq(payments.status, 'COMPLETED')))
    .orderBy(desc(payments.createdAt))
    .limit(1);
  const paid = paidRows[0];

  // The QR points at the table's own order page, which is the one page a customer
  // can open without an account. Without a table there is nothing honest to
  // encode, so the receipt simply has no code.
  const headerRows = await headers();
  const host = headerRows.get('x-forwarded-host') ?? headerRows.get('host') ?? '';
  const proto = headerRows.get('x-forwarded-proto') ?? 'https';
  // A table receipt opens that table's own order page. A takeaway receipt has no
  // table, so it opens the branch's public page instead - every receipt carries a
  // code the customer can actually use.
  const qrPath = table?.qrToken ? `/order/${table.qrToken}` : `/shop/${order.branchId}`;
  const qrTarget = host ? `${proto}://${host}${qrPath}` : null;
  const qrDataUrl = qrTarget
    ? await QRCode.toDataURL(qrTarget, { margin: 0, width: 480, errorCorrectionLevel: 'M' })
    : null;

  const placedAt = new Date(order.placedAt ?? order.createdAt);
  const date = `${String(placedAt.getDate()).padStart(2, '0')}/${String(placedAt.getMonth() + 1).padStart(2, '0')}/${placedAt.getFullYear()}`;
  const time = `${String(placedAt.getHours()).padStart(2, '0')}:${String(placedAt.getMinutes()).padStart(2, '0')}`;
  const serviceLabel =
    order.serviceType === 'DINE_IN'
      ? `صالة${table?.tableNumber ? ` · ترابيزة ${table.tableNumber}` : ''}`
      : 'تيك أواي';

  return (
    <main className="receipt mx-auto w-[76mm] bg-white p-[3mm] text-black">
      <PrintOnLoad />
      <style>{`
        .receipt-line { display: flex; align-items: baseline; gap: 6px; }
        .receipt-line .lead { flex: 1; border-bottom: 1px dotted #000; transform: translateY(-3px); min-width: 6px; }
        .receipt-num { font-variant-numeric: tabular-nums; letter-spacing: .2px; }
        @media print {
          .receipt { width: 76mm; }
          .receipt-band { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
      `}</style>

      <header className="text-center">
        <h1 className="text-[15px] font-bold">{context?.cafeName ?? ''}</h1>
        <p className="mt-1 text-[7px] tracking-[2px]">إيصال شراء</p>
        <p className="mt-1 text-[8px]">{context?.branchName ?? ''}</p>
      </header>

      <div className="mt-3 border-t border-black pt-0" />

      <section className="mt-4 text-center">
        <p className="text-[7px] tracking-[3px]">رقم الطلب</p>
        <p className="receipt-num text-[64px] font-black leading-none tracking-[-2px]">{order.orderNumber}</p>
      </section>

      <div className="mt-4 border-t border-black" />
      <section className="mt-2.5 text-[8px] leading-[1.6]">
        <div className="flex justify-between gap-2">
          <span>التاريخ</span>
          <span className="receipt-num">
            {date} · {time}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span>الكاشير</span>
          <span>{cashierRows[0]?.name ?? '—'}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span>نوع الطلب</span>
          <span>{serviceLabel}</span>
        </div>
      </section>

      <div className="mt-3 border-t border-black" />
      <p className="mb-1 mt-1 text-[7px] font-bold tracking-[1.5px]">الأصناف</p>
      <ul className="text-[8px]">
        {order.items.map((item) => (
          <li key={item.id} className="mt-2.5">
            <div className="receipt-line">
              <span className="whitespace-nowrap">
                {item.productNameAr ?? item.productName}{' '}
                <span className="receipt-num text-[7.5px]">×{item.quantity}</span>
              </span>
              <span className="lead" />
              <span className="receipt-num">{money(item.lineTotalMinor)}</span>
            </div>
            {item.modifiers.length > 0 ? (
              <p className="mt-px text-[7px] opacity-75">
                {item.modifiers.map((modifier) => modifier.name).join(' · ')}
              </p>
            ) : null}
          </li>
        ))}
      </ul>

      <div className="mb-2 mt-3 border-t border-black opacity-30" />
      <section className="text-[8px] leading-[1.7]">
        <div className="flex justify-between">
          <span>المجموع</span>
          <span className="receipt-num">{money(order.subtotalMinor)}</span>
        </div>
        {order.discountMinor > 0 ? (
          <div className="flex justify-between">
            <span>الخصم</span>
            <span className="receipt-num">− {money(order.discountMinor)}</span>
          </div>
        ) : null}
        {order.serviceChargeMinor > 0 ? (
          <div className="flex justify-between">
            <span>الخدمة</span>
            <span className="receipt-num">{money(order.serviceChargeMinor)}</span>
          </div>
        ) : null}
        {order.taxMinor > 0 ? (
          <div className="flex justify-between">
            <span>الضريبة</span>
            <span className="receipt-num">{money(order.taxMinor)}</span>
          </div>
        ) : null}
      </section>

      <div className="receipt-band mt-2 flex items-baseline justify-between gap-2 bg-black px-3 py-2.5 text-white">
        <span className="text-[12px] font-bold">الإجمالي</span>
        <span className="receipt-num text-[16px] font-bold">
          {money(order.totalMinor)} <span className="text-[9px] font-bold">{order.currency}</span>
        </span>
      </div>

      <div className="mt-2.5 flex justify-between gap-2 text-[8px]">
        <span>طريقة الدفع</span>
        <span className="font-bold">
          {paid ? `${METHOD_LABEL[paid.method] ?? paid.method} · مدفوع` : 'غير مدفوع'}
        </span>
      </div>

      {qrDataUrl ? (
        <div className="mt-4 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qrDataUrl} alt="" className="mx-auto h-[34mm] w-[34mm]" />
          <p className="mt-1.5 text-[7px]">{table?.qrToken ? 'امسح لمتابعة طلبك' : 'امسح لقائمة الفرع'}</p>
        </div>
      ) : null}

      <footer className="mt-5 text-center">
        <p className="text-[11px] font-bold">شكرًا لزيارتك</p>
        <p className="mt-0.5 text-[7px]">نتشرف بعودتك</p>
        <p className="receipt-num mt-3 text-[7px] tracking-[1px]">ORDER {order.orderNumber}</p>
      </footer>
    </main>
  );
}
