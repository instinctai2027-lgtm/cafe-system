import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';

import { getDb } from '@/db';
import { CUSTOMER_COOKIE, resolveCustomerSession } from '@/server/services/customer-auth';
import { getCustomerAccount } from '@/server/services/customer-ledger';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { formatMoney } from '@/lib/ui/format';
import { OrderBarcode } from '@/components/order-barcode';
import { RotateBarcode } from '@/components/rotate-barcode';

export const dynamic = 'force-dynamic';

/**
 * The customer's own page.
 *
 * A customer session is the only thing that opens it: no staff permission, no
 * tenant from the address. Wallet and points come from their ledgers, and the
 * barcode is the one the cashier scans at the counter.
 */
export default async function CustomerAccountPage() {
  const store = await cookies();
  const token = store.get(CUSTOMER_COOKIE)?.value;
  if (!token) redirect('/c/login');

  const db = getDb();
  const session = await resolveCustomerSession(db, token);
  if (!session) redirect('/c/login');

  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);

  const account = await getCustomerAccount(db, {
    tenantId: session.tenantId,
    customerId: session.customerId,
    name: session.name,
    phone: session.phone,
    barcode: session.barcode,
    createdAt: session.createdAt,
  });

  return (
    <main className="mx-auto flex max-w-md flex-col gap-4 px-5 py-8">
      <header className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{t('c.accountTitle')}</h1>
          <p className="text-sm text-neutral-500">{account.customer.name}</p>
        </div>
        <Link href="/c/login" className="text-xs text-neutral-500 underline">
          {t('c.signOut')}
        </Link>
      </header>

      <section className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-neutral-200 bg-white p-4">
          <p className="text-xs text-neutral-500">{t('c.wallet')}</p>
          <p className="mt-1 text-xl font-semibold">
            {formatMoney(account.wallet.balanceMinor, account.wallet.currency)}
          </p>
        </div>
        <div className="rounded-2xl border border-neutral-200 bg-white p-4">
          <p className="text-xs text-neutral-500">{t('c.points')}</p>
          <p className="mt-1 text-xl font-semibold">{account.loyalty.points}</p>
        </div>
      </section>

      <section className="rounded-2xl border border-neutral-200 bg-white p-4">
        <p className="text-xs text-neutral-500">{t('c.barcode')}</p>
        <p className="mt-1 text-center font-mono text-lg tracking-[0.2em]" dir="ltr">
          {account.customer.barcode}
        </p>
        <p className="mt-1 text-center text-xs text-neutral-400">{t('c.barcodeHint')}</p>
        <RotateBarcode />
      </section>

      {account.orders[0] && !['PAID', 'CANCELLED', 'VOID'].includes(account.orders[0].status) ? (
        <section className="flex flex-col items-center gap-1 rounded-2xl border border-neutral-200 bg-white p-4">
          <p className="text-xs text-neutral-500">{t('c.orderBarcodeHint')}</p>
          <p className="text-sm font-medium">#{account.orders[0].orderNumber}</p>
          <OrderBarcode value={String(account.orders[0].orderNumber)} height={48} />
        </section>
      ) : null}

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-neutral-600">{t('c.orders')}</h2>
        {account.orders.length === 0 ? (
          <p className="rounded-2xl border border-neutral-200 bg-white p-4 text-sm text-neutral-500">
            {t('c.noOrders')}
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-neutral-100 rounded-2xl border border-neutral-200 bg-white">
            {account.orders.map((order) => (
              <li key={order.id} className="flex items-center justify-between px-4 py-2.5 text-sm">
                <span className="font-medium">#{order.orderNumber}</span>
                <span className="text-neutral-500">{t(`status.${order.status}` as 'status.PENDING')}</span>
                <span className="font-semibold">{formatMoney(order.totalMinor, order.currency)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-neutral-600">{t('c.walletHistory')}</h2>
        {account.walletHistory.length === 0 ? (
          <p className="rounded-2xl border border-neutral-200 bg-white p-4 text-sm text-neutral-500">
            {t('c.noMovements')}
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-neutral-100 rounded-2xl border border-neutral-200 bg-white">
            {account.walletHistory.map((row, index) => (
              <li key={index} className="flex items-center justify-between px-4 py-2 text-xs">
                <span className="text-neutral-500">{row.kind}</span>
                <span className={row.amountMinor < 0 ? 'text-red-700' : 'text-emerald-700'}>
                  {formatMoney(row.amountMinor, account.wallet.currency)}
                </span>
                <span className="text-neutral-400">
                  {formatMoney(row.balanceAfterMinor, account.wallet.currency)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
