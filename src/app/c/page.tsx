import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { and, eq } from 'drizzle-orm';

import { getDb } from '@/db';
import { branches, organizations } from '@/db/schema';
import { CUSTOMER_COOKIE, resolveCustomerSession } from '@/server/services/customer-auth';
import { getCustomerAccount } from '@/server/services/customer-ledger';
import { getBranchMenu } from '@/server/services/menu';
import { getBrandLogo } from '@/server/services/brand';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { formatMoney } from '@/lib/ui/format';
import { OrderBarcode } from '@/components/order-barcode';
import { RotateBarcode } from '@/components/rotate-barcode';
import { CustomerShop } from '@/components/customer-shop';
import { LanguageToggle } from '@/components/language-toggle';
import { ThemeToggle } from '@/components/theme-toggle';
import { LiveRefresh } from '@/components/live-refresh';

export const dynamic = 'force-dynamic';

/**
 * The customer's own page: the cafe, its menu, and their account.
 *
 * A customer session is the only thing that opens it: no staff permission, no
 * tenant from the address. Wallet and points come from their ledgers, the menu
 * from their branch, and the barcode is the one the cashier scans at the counter.
 * The page follows the device's light or dark setting, and switches language
 * without losing the session.
 */
export default async function CustomerAccountPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const store = await cookies();
  const token = store.get(CUSTOMER_COOKIE)?.value;
  if (!token) redirect('/c/login');

  const db = getDb();
  const session = await resolveCustomerSession(db, token);
  if (!session) redirect('/c/login');

  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
    translate(locale, key, values);

  const account = await getCustomerAccount(db, {
    tenantId: session.tenantId,
    customerId: session.customerId,
    name: session.name,
    phone: session.phone,
    barcode: session.barcode,
    createdAt: session.createdAt,
  });

  // The branch the customer is standing in, or the first one open for orders.
  const requested = (await searchParams).branch;
  const branchRows = await db
    .select({
      id: branches.id,
      name: branches.name,
      currency: branches.currency,
      isActive: branches.isActive,
      organizationName: organizations.name,
      organizationSlug: organizations.slug,
    })
    .from(branches)
    .innerJoin(organizations, eq(organizations.id, branches.tenantId))
    .where(and(eq(branches.tenantId, session.tenantId), eq(branches.isActive, true)));
  const branch = branchRows.find((row) => row.id === requested) ?? branchRows[0] ?? null;

  const [logo, menu] = branch
    ? await Promise.all([
        getBrandLogo(db, session.tenantId),
        getBranchMenu(db, { tenantId: session.tenantId, branchId: branch.id }),
      ])
    : [null, null];

  const cafeName = branch?.organizationName ?? '';

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 bg-neutral-50 px-5 py-6 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <header className="flex flex-col gap-2">
        <div className="flex min-w-0 items-center gap-3">
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logo}
              alt=""
              className="h-11 w-11 rounded-full object-cover ring-1 ring-neutral-200 dark:ring-neutral-800"
            />
          ) : (
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-neutral-900 text-sm font-semibold text-white dark:bg-white dark:text-neutral-900">
              {cafeName.slice(0, 1)}
            </div>
          )}
          <div className="min-w-0">
            <h1 className="truncate text-lg font-semibold leading-tight">{cafeName}</h1>
            <p className="truncate text-xs text-neutral-500 dark:text-neutral-400">
              {branch ? branch.name : t('c.accountTitle')} · {account.customer.name}
            </p>
          </div>
        </div>
        <div className="flex items-center justify-end gap-1.5">
          <ThemeToggle />
          <LanguageToggle />
          <Link href="/c/login" className="text-xs text-neutral-500 underline dark:text-neutral-400">
            {t('c.signOut')}
          </Link>
        </div>
      </header>

      <section className="grid grid-cols-2 gap-3">
        <div className="rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900">
          <p className="text-xs text-neutral-500 dark:text-neutral-400">{t('c.wallet')}</p>
          <p className="mt-1 text-xl font-semibold">
            {formatMoney(account.wallet.balanceMinor, account.wallet.currency)}
          </p>
        </div>
        <div className="rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900">
          <p className="text-xs text-neutral-500 dark:text-neutral-400">{t('c.points')}</p>
          <p className="mt-1 text-xl font-semibold">{account.loyalty.points}</p>
        </div>
      </section>

      {branch && menu ? (
        <CustomerShop
          branchId={branch.id}
          currency={branch.currency}
          walletBalanceMinor={account.wallet.balanceMinor}
          points={account.loyalty.points}
          sections={menu.categories.map((category) => ({
            id: category.id,
            name: category.name,
            nameAr: category.nameAr,
            products: category.products.map((product) => ({
              id: product.id,
              name: product.name,
              nameAr: product.nameAr,
              priceMinor: product.priceMinor,
              isAvailable: product.isAvailable && !product.is86,
              modifierGroups: product.modifierGroups.map((group) => ({
                id: group.id,
                name: group.name,
                nameAr: group.nameAr,
                isRequired: group.isRequired,
                minSelect: group.minSelect,
                maxSelect: group.maxSelect,
                modifiers: group.modifiers.map((modifier) => ({
                  id: modifier.id,
                  name: modifier.name,
                  nameAr: modifier.nameAr,
                  priceDeltaMinor: modifier.priceDeltaMinor,
                  isDefault: modifier.isDefault,
                })),
              })),
            })),
          }))}
        />
      ) : (
        <p className="rounded-2xl border border-neutral-200 bg-white p-4 text-sm text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900">
          {t('c.noBranch')}
        </p>
      )}

      <section className="rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-900">
        <p className="text-xs text-neutral-500 dark:text-neutral-400">{t('c.barcode')}</p>
        <p className="mt-1 text-center font-mono text-lg tracking-[0.2em]" dir="ltr">
          {account.customer.barcode}
        </p>
        {/* The number alone is not scannable: the counter reads a Code 128 image,
            the same one an order's barcode uses. */}
        <div className="mt-2 flex justify-center">
          <OrderBarcode value={account.customer.barcode} height={56} />
        </div>
        <p className="mt-1 text-center text-xs text-neutral-400">{t('c.barcodeHint')}</p>
        <RotateBarcode />
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-neutral-600 dark:text-neutral-300">{t('c.orders')}</h2>
        {account.orders.length === 0 ? (
          <p className="rounded-2xl border border-neutral-200 bg-white p-4 text-sm text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900">
            {t('c.noOrders')}
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-neutral-100 rounded-2xl border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
            {account.orders.map((order) => (
              <li key={order.id} className="flex items-center justify-between px-4 py-2.5 text-sm">
                <span className="font-medium">#{order.orderNumber}</span>
                <span className="text-neutral-500 dark:text-neutral-400">
                  {t(`status.${order.status}` as 'status.PENDING')}
                </span>
                <span className="font-semibold">{formatMoney(order.totalMinor, order.currency)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h2 className="text-sm font-semibold text-neutral-600 dark:text-neutral-300">{t('c.walletHistory')}</h2>
        {account.walletHistory.length === 0 ? (
          <p className="rounded-2xl border border-neutral-200 bg-white p-4 text-sm text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900">
            {t('c.noMovements')}
          </p>
        ) : (
          <ul className="flex flex-col divide-y divide-neutral-100 rounded-2xl border border-neutral-200 bg-white dark:divide-neutral-800 dark:border-neutral-800 dark:bg-neutral-900">
            {account.walletHistory.map((row, index) => (
              <li key={index} className="flex items-center justify-between px-4 py-2 text-xs">
                <span className="text-neutral-500 dark:text-neutral-400">{row.kind}</span>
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

      {/* The order status moves while the customer is looking at it. */}
      {branch ? <LiveRefresh branchId={branch.id} fallbackMs={20_000} /> : null}
    </main>
  );
}
