import { getDb } from '@/db';
import { isSettled } from '@/server/services/settled';
import { and, desc, eq, isNull } from 'drizzle-orm';
import QRCode from 'qrcode';
import { headers } from 'next/headers';
import { branches, diningTables, organizations, payments, users } from '@/db/schema';
import { requirePagePermission } from '@/server/auth/page';
import { customerBaseUrl } from '@/lib/public-url';
import { readPublicLink } from '@/server/services/public-link';
import { getOrderForActor } from '@/server/services/orders-read';
import { PrintOnLoad } from './print-on-load';
import { OrderBarcode } from '@/components/order-barcode';
import { orderStatusToken } from '@/lib/order-token';

export const dynamic = 'force-dynamic';

/**
 * Money on the roll without the currency repeated on every line.
 *
 * A thermal receipt reads better with bare numbers: the currency is stated once,
 * beside the total, instead of six times down the column.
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
 * The design is quiet on purpose: a hairline frame around the cafe's name, room
 * between the lines, and a single heavy rule above the total. The order number
 * sits at the top right, sized to be found without shouting, because the paper is
 * handed over and read rather than looked for across a room.
 */
export default async function ReceiptPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const actor = await requirePagePermission('order:read');
  const db = getDb();
  const order = await getOrderForActor(db, { actor, orderId });

  const contextRows = await db
    .select({ cafeName: organizations.name, cafeSlug: organizations.slug, logo: organizations.logoDataUrl, branchName: branches.name })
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
    .select({ method: payments.method })
    .from(payments)
    .where(and(eq(payments.orderId, order.id), isSettled(), isNull(payments.refundOfPaymentId)))
    .orderBy(desc(payments.createdAt))
    .limit(1);
  const paid = paidRows[0];

  // Every receipt opens THAT order's status page: the token carries the order id
  // and is signed, so the customer sees their own order and nothing else. The
  // table's menu is still one tap away from there.
  const headerRows = await headers();
  const host = headerRows.get('x-forwarded-host') ?? headerRows.get('host') ?? '';
  const proto = headerRows.get('x-forwarded-proto') ?? 'https';
  const statusToken = orderStatusToken(order.id);
  const qrPath = `/o/${statusToken}`;
  // The code is scanned by a customer, so it opens the customer site rather than
  // the staff system the receipt was printed from.
  const link = await readPublicLink(db, order.tenantId);
  const qrTarget = `${link.effective ?? customerBaseUrl(host, proto)}${qrPath}`;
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
  // The Latin line is a second reading of the name, so it earns its place only
  // when the name itself is Arabic. A cafe already named in Latin does not need
  // its own name twice.
  const cafeName = context?.cafeName ?? '';
  const latinName = /[\u0600-\u06FF]/.test(cafeName)
    ? (context?.cafeSlug ?? '').replace(/[-_]+/g, ' ').toUpperCase()
    : '';

  return (
    <main className="receipt mx-auto w-[76mm] bg-white p-[3mm] text-black">
      <PrintOnLoad />
      <style>{`
        .receipt-num { font-variant-numeric: tabular-nums; letter-spacing: .2px; }
        .receipt-frame { border: 1px solid #000; }
        .receipt-hair { border-top: 1px solid #000; opacity: .35; }
        @media print {
          .receipt { width: 76mm; }
        }
      `}</style>

      <header className="receipt-frame px-[3mm] pb-[3mm] pt-[4mm] text-center">
        {context?.logo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={context.logo}
            alt=""
            className="mx-auto mb-[2mm] h-[12mm] w-auto [filter:grayscale(1)_contrast(1.4)]"
          />
        ) : null}
        <h1 className="text-[13px] font-medium tracking-[3px]">{cafeName}</h1>
        {latinName ? <p className="mt-[2mm] text-[7px] tracking-[5px]">{latinName}</p> : null}
        <p className="mt-[3mm] text-[7px] tracking-[1px]">{context?.branchName ?? ''}</p>
      </header>

      {/*
        The 1-D code at the top is what a till scanner reads: Code 128 of the order
        number, which is what the counter's search field takes. The signed token
        that opens this order's status page lives in the QR at the bottom - it is
        far too long to print legibly on a 76mm roll as a 1-D code.
      */}
      <section className="mt-[3mm] flex flex-col items-center gap-[1mm]">
        {/* Two pixels a module: at 1.4 the bars came out about a third of a
            millimetre wide, which a cheap thermal head prints and a scanner at
            the counter sometimes refuses. A six-digit number still fits inside
            the 76 mm paper at this width. */}
        <OrderBarcode value={String(order.orderNumber)} height={44} width={2} />
        <p className="receipt-num text-[7px] tracking-[2px]">ORDER {order.orderNumber}</p>
      </section>

      <section className="mt-[4mm] flex items-end justify-between gap-3">
        <div>
          <p className="text-[7px] tracking-[2px]">رقم الطلب</p>
          <p className="receipt-num mt-[1mm] flex items-baseline gap-[2mm] text-[24px] font-semibold leading-none tracking-tight">
            <span>{order.orderNumber}</span>
            {order.editedAt ? (
              <span className="text-[8px] font-normal tracking-normal">(معدل)</span>
            ) : null}
          </p>
        </div>
        <div className="text-left text-[7px] leading-[1.9]">
          <p className="receipt-num">{date}</p>
          <p>
            <span className="receipt-num">{time}</span> · {cashierRows[0]?.name ?? '—'}
          </p>
          <p>{serviceLabel}</p>
        </div>
      </section>

      <div className="receipt-hair mt-[4mm]" />

      <ul className="mt-[3mm] text-[8px]">
        {order.items.map((item) => (
          <li key={item.id} className="mt-[2.5mm]">
            <div className="flex items-baseline justify-between gap-3">
              <span>
                {item.productNameAr ?? item.productName}{' '}
                <span className="receipt-num text-[7.5px] opacity-70">×{item.quantity}</span>
              </span>
              <span className="receipt-num">{money(item.lineTotalMinor)}</span>
            </div>
            {item.modifiers.length > 0 ? (
              <ul className="mt-px text-[7px] opacity-70">
                {item.modifiers.map((modifier) => (
                  <li key={modifier.modifierId} className="flex justify-between gap-3">
                    <span>{modifier.name}</span>
                    {modifier.priceDeltaMinor !== 0 ? (
                      <span className="receipt-num">
                        {modifier.priceDeltaMinor > 0 ? '+' : '-'}
                        {money(Math.abs(modifier.priceDeltaMinor))}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>

      <div className="receipt-hair mt-[4mm]" />

      <section className="mt-[3mm] text-[8px] leading-[2]">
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

      <div className="mt-[3mm] border-t border-black" />
      <div className="mt-[2mm] flex items-baseline justify-between gap-3">
        <span className="text-[11px] tracking-[1px]">الإجمالي</span>
        <bdi className="receipt-num text-[18px]">
          {money(order.totalMinor)} <span className="text-[9px]">{order.currency}</span>
        </bdi>
      </div>

      <div className="mt-[3mm] flex justify-between gap-3 text-[7px]">
        <span>طريقة الدفع</span>
        <span>{paid ? `${METHOD_LABEL[paid.method] ?? paid.method} · مدفوع` : 'غير مدفوع'}</span>
      </div>

      {qrDataUrl ? (
        <div className="mt-[5mm] text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qrDataUrl} alt="" className="mx-auto h-[34mm] w-[34mm]" />
          <p className="mt-[1.5mm] text-[7px]">
            امسح لمتابعة حالة الطلب
          </p>
        </div>
      ) : null}

      <footer className="mt-[5mm] text-center">
        <p className="text-[10px] tracking-[1px]">شكرًا لزيارتك</p>
        <p className="receipt-num mt-[4mm] text-[7px] tracking-[1px]">ORDER {order.orderNumber}</p>
      </footer>
    </main>
  );
}
