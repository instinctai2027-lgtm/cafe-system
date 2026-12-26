import Link from 'next/link';
import { getDb } from '@/db';
import { getBranchMenu } from '@/server/services/menu';
import { resolveTableByQrToken } from '@/server/services/table-context';
import { PublicOrderScreen } from './public-order-screen';
import { toComposerCategories } from '@/lib/ui/composer-mapping';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';

export const dynamic = 'force-dynamic';

export default async function TableOrderPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = getDb();

  const locale = await getLocale();
  let context;
  try {
    context = await resolveTableByQrToken(db, token);
  } catch {
    return (
      <main className="mx-auto max-w-md px-6 py-16 text-center">
        <h1 className="text-lg font-semibold">{translate(locale, 'public.invalidTable')}</h1>
        <p className="mt-2 text-sm text-neutral-500">{translate(locale, 'public.askStaff')}</p>
        {/* A dead code should not be a dead end: the customer can still browse. */}
        <Link
          href="/shop"
          className="mt-5 inline-flex rounded-xl border border-neutral-300 px-4 py-2.5 text-sm font-medium"
        >
          {translate(locale, 'shop.browseCafes')}
        </Link>
      </main>
    );
  }

  const menu = await getBranchMenu(db, { tenantId: context.branch.tenantId, branchId: context.branch.id });

  return (
    <PublicOrderScreen
      mode="QR"
      token={token}
      tableNumber={context.tableNumber}
      branchName={context.branch.name}
      currency={context.branch.currency}
      taxRateBp={context.branch.taxRateBp}
      serviceChargeBp={context.branch.serviceChargeBp}
      categories={toComposerCategories(menu.categories)}
    />
  );
}
