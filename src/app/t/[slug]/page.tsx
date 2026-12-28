import { redirect } from 'next/navigation';
import Link from 'next/link';
import { and, eq, sql } from 'drizzle-orm';

import { getDb } from '@/db';
import { branches, diningTables } from '@/db/schema';
import { parseTableSlug } from '@/lib/short-link';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';

export const dynamic = 'force-dynamic';

/**
 * The short table address: `/t/costa-3`.
 *
 * It carries no secret - a branch and a table number - so it is the address that
 * goes on the printed code and in the admin screen. The token address it leads
 * to is the one the order actually uses, which means a code printed before this
 * existed keeps working exactly as it did.
 */
export default async function ShortTablePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const locale = await getLocale();
  const parsed = parseTableSlug(decodeURIComponent(slug));

  if (parsed) {
    const db = getDb();
    const rows = await db
      .select({ qrToken: diningTables.qrToken })
      .from(diningTables)
      .innerJoin(branches, eq(branches.id, diningTables.branchId))
      .where(
        and(
          eq(diningTables.isActive, true),
          sql`lower(regexp_replace(${branches.code}, '[^a-zA-Z0-9]+', '-', 'g')) = ${parsed.branch}`,
          sql`lower(regexp_replace(${diningTables.tableNumber}, '[^a-zA-Z0-9]+', '-', 'g')) = ${parsed.table}`,
        ),
      )
      .limit(2);

    // One match is the table. Two means the same branch code exists twice, and
    // guessing which cafe the customer meant would send the order to the wrong
    // one, so the page says it does not know instead.
    if (rows.length === 1) redirect(`/order/${rows[0]!.qrToken}`);
  }

  return (
    <main className="mx-auto max-w-md px-6 py-16 text-center">
      <h1 className="text-lg font-semibold">{translate(locale, 'public.invalidTable')}</h1>
      <p className="mt-2 text-sm text-neutral-500">{translate(locale, 'public.askStaff')}</p>
      <Link href="/shop" className="mt-5 inline-flex rounded-xl border border-neutral-300 px-4 py-2.5 text-sm font-medium">
        {translate(locale, 'shop.browseCafes')}
      </Link>
    </main>
  );
}
