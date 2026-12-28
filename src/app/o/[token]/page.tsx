import { notFound } from 'next/navigation';
import { and, eq } from 'drizzle-orm';

import { getDb } from '@/db';
import { branches, orderItems, orders, organizations } from '@/db/schema';
import { getBrandLogo } from '@/server/services/brand';
import { orderIdFromStatusToken } from '@/lib/order-token';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { formatMoney } from '@/lib/ui/format';
import { StatusPoller } from '@/components/status-poller';

export const dynamic = 'force-dynamic';

/**
 * One order's status, for the customer holding the receipt.
 *
 * The receipt's QR opens this page and nothing else: the token carries the order
 * id and is signed, so the page cannot be pointed at another order by editing the
 * address. No sign-in is needed - the token is the permission - and the page
 * shows the same things the receipt does: the number, the items, the total and
 * where the order has got to. It re-reads itself while it is open.
 */

const PROGRESS: Record<string, number> = {
  SUBMITTED: 1,
  IN_PREP: 2,
  READY: 3,
  SERVED: 4,
  PAID: 4,
};

export default async function OrderStatusPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const orderId = orderIdFromStatusToken(decodeURIComponent(token));
  if (!orderId) notFound();

  const db = getDb();
  const orderRows = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  const order = orderRows[0];
  if (!order) notFound();

  const [branchRows, items, logo] = await Promise.all([
    db
      .select({
        name: branches.name,
        currency: branches.currency,
        organizationName: organizations.name,
      })
      .from(branches)
      .innerJoin(organizations, eq(organizations.id, branches.tenantId))
      .where(and(eq(branches.id, order.branchId), eq(branches.tenantId, order.tenantId)))
      .limit(1),
    db
      .select()
      .from(orderItems)
      .where(and(eq(orderItems.tenantId, order.tenantId), eq(orderItems.orderId, order.id)))
      .orderBy(orderItems.createdAt),
    getBrandLogo(db, order.tenantId),
  ]);

  const branch = branchRows[0];
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
    translate(locale, key, values);
  const currency = branch?.currency ?? order.currency;
  const step = PROGRESS[order.status] ?? 0;

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 bg-neutral-50 px-5 py-8 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <StatusPoller />
      <header className="flex flex-col items-center gap-2 text-center">
        {logo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={logo}
            alt=""
            className="h-14 w-14 rounded-full object-cover ring-1 ring-neutral-200 dark:ring-neutral-800"
          />
        ) : null}
        <h1 className="text-lg font-semibold">{branch?.organizationName ?? ''}</h1>
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          {branch?.name ?? ''} · {t('statusPage.title')}
        </p>
      </header>

      <section className="rounded-2xl border border-neutral-200 bg-white p-5 text-center dark:border-neutral-800 dark:bg-neutral-900">
        <p className="text-xs text-neutral-500 dark:text-neutral-400">{t('statusPage.orderNumber')}</p>
        <p className="text-4xl font-semibold tracking-tight">#{order.orderNumber}</p>
        <p className="mt-2 text-sm font-medium">{t(`status.${order.status}` as 'status.PENDING')}</p>
        <div className="mt-3 flex items-center justify-center gap-1.5">
          {[1, 2, 3, 4].map((entry) => (
            <span
              key={entry}
              className={`h-1.5 w-10 rounded-full ${
                step >= entry ? 'bg-neutral-900 dark:bg-white' : 'bg-neutral-200 dark:bg-neutral-800'
              }`}
            />
          ))}
        </div>
      </section>

      <section className="rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900">
        <h2 className="mb-2 text-xs font-medium text-neutral-500 dark:text-neutral-400">
          {t('statusPage.items')}
        </h2>
        <ul className="flex flex-col gap-1.5">
          {items.map((item) => (
            <li key={item.id} className="flex items-start justify-between gap-3 text-sm">
              <span className="min-w-0">
                <span className="block truncate">
                  {item.quantity}× {locale === 'ar' && item.productNameArSnapshot ? item.productNameArSnapshot : item.productNameSnapshot}
                </span>
                {item.modifiersSnapshot.length > 0 ? (
                  <span className="block text-xs text-neutral-500 dark:text-neutral-400">
                    {item.modifiersSnapshot.map((modifier) => modifier.name).join(' · ')}
                  </span>
                ) : null}
              </span>
              <span className="whitespace-nowrap">{formatMoney(item.lineTotalMinor, currency)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex items-center justify-between border-t border-neutral-100 pt-2 text-sm dark:border-neutral-800">
          <span className="text-neutral-500 dark:text-neutral-400">{t('statusPage.total')}</span>
          <span className="font-semibold">{formatMoney(order.totalMinor, currency)}</span>
        </div>
      </section>

      <p className="text-center text-xs text-neutral-400">{t('statusPage.refreshHint')}</p>
    </main>
  );
}
