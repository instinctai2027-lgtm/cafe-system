import Link from 'next/link';
import { eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { branches, organizations } from '@/db/schema';
import { getBranchMenu } from '@/server/services/menu';
import { cookies } from 'next/headers';
import { getLocale } from '@/lib/i18n/server';
import { CUSTOMER_COOKIE, resolveCustomerSession } from '@/server/services/customer-auth';
import { CustomerCart } from '@/components/customer-cart';
import { translate } from '@/lib/i18n/dictionary';
import { formatMoney } from '@/lib/ui/format';

export const dynamic = 'force-dynamic';

/**
 * The customer site's menu.
 *
 * The branch is in the address on purpose: the branch is what identifies the
 * organisation, so the site never has to guess which cafe a visitor means, and one
 * cafe can never be shown another's menu by editing a query string.
 *
 * Everything on this page is public and read-only - the menu, the prices, and how
 * this branch serves (counter pickup or waiter). Ordering, accounts and the wallet
 * come next and hang off this shell.
 */
export default async function ShopBranchPage({ params }: { params: Promise<{ branchId: string }> }) {
  const { branchId } = await params;
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
    translate(locale, key, values);
  const db = getDb();

  const rows = await db
    .select({
      id: branches.id,
      tenantId: branches.tenantId,
      name: branches.name,
      currency: branches.currency,
      serviceMode: branches.serviceMode,
      isActive: branches.isActive,
      organizationName: organizations.name,
      organizationSlug: organizations.slug,
    })
    .from(branches)
    .innerJoin(organizations, eq(organizations.id, branches.tenantId))
    .where(eq(branches.id, branchId))
    .limit(1);
  const branch = rows[0];

  if (!branch || !branch.isActive) {
    return (
      <main className="mx-auto max-w-md px-6 py-16 text-center">
        <h1 className="text-lg font-semibold">{t('shop.closed')}</h1>
        <p className="mt-2 text-sm text-neutral-500">{t('shop.closedBody')}</p>
        <Link
          href="/shop"
          className="mt-5 inline-flex rounded-xl border border-neutral-300 px-4 py-2.5 text-sm font-medium"
        >
          {t('shop.browseCafes')}
        </Link>
      </main>
    );
  }

  const menu = await getBranchMenu(db, { tenantId: branch.tenantId, branchId: branch.id });

  // A signed-in customer can order from this page; everyone else still sees the
  // menu, because ordering needs an account to attach the order to.
  const cookieStore = await cookies();
  const customerToken = cookieStore.get(CUSTOMER_COOKIE)?.value;
  const customer = customerToken ? await resolveCustomerSession(db, customerToken) : null;
  const orderableProducts = menu.categories
    .flatMap((category) => category.products)
    .filter((product) => product.isAvailable && !product.is86)
    .map((product) => ({
      id: product.id,
      name: locale === 'ar' ? (product.nameAr ?? product.name) : product.name,
      priceMinor: product.priceMinor,
    }));

  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-8">
      <header className="flex flex-col gap-1">
        {/* The cafe first, the branch under it: a customer needs to know where they are. */}
        <Link
          href={`/shop/o/${branch.organizationSlug}`}
          className="text-sm font-medium text-neutral-500 hover:text-neutral-700"
        >
          {branch.organizationName}
        </Link>
        <h1 className="text-2xl font-semibold">{branch.name}</h1>
        <p className="text-sm text-neutral-500">
          {branch.serviceMode === 'SELF_SERVICE' ? t('shop.selfService') : t('shop.waiterService')}
        </p>
      </header>

      {menu.categories.map((category) => (
        <section key={category.id} className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold text-neutral-500">
            {locale === 'ar' ? (category.nameAr ?? category.name) : category.name}
          </h2>
          <ul className="flex flex-col divide-y divide-neutral-100 rounded-xl border border-neutral-200 bg-white">
            {category.products.map((product) => (
              <li key={product.id} className="flex items-baseline gap-2 px-3 py-1.5">
                <span className="text-sm font-medium">
                  {locale === 'ar' ? (product.nameAr ?? product.name) : product.name}
                </span>
                <span className="text-sm font-semibold text-neutral-700">
                  {formatMoney(product.priceMinor, branch.currency)}
                </span>
                {!product.isAvailable || product.is86 ? (
                  <span className="text-xs text-amber-700">{t('shop.unavailable')}</span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ))}

      {/*
       * In waiter service the order is taken by the waiter at the table, so the
       * site does not offer an order button that the workflow would not accept.
       * A "call the waiter" action is a separate feature, not a relabel of this.
       */}
      {customer ? (
        <CustomerCart
          branchId={branch.id}
          products={orderableProducts}
          currency={branch.currency}
        />
      ) : (
        <Link
          href={`/c/login?branch=${branch.id}`}
          className="self-center rounded-xl bg-neutral-900 px-5 py-3 text-sm font-medium text-white"
        >
          {t('c.signInToOrder')}
        </Link>
      )}
    </main>
  );
}
