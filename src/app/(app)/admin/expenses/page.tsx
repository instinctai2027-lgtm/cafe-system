import { getDb } from '@/db';
import { requirePagePermission } from '@/server/auth/page';
import { listBranchesForActor } from '@/server/services/branches';
import { listExpenses, profitSummary } from '@/server/services/expenses';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { ExpensesScreen } from './expenses-screen';

export const dynamic = 'force-dynamic';

/**
 * Expenses and what is left of the takings.
 *
 * The owner's question is one question - did this month make money - so the totals
 * sit above the rows that make them up, and the rows are the expenses themselves,
 * newest first, with the category and the way it was paid.
 */
export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; days?: string }>;
}) {
  const actor = await requirePagePermission('expense:read');
  const db = getDb();
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const params = await searchParams;

  const branches = await listBranchesForActor(db, actor);
  const branch = branches.find((entry) => entry.id === params.branch) ?? branches[0];
  if (!branch) return <p className="text-sm text-neutral-500">{t('common.noBranch')}</p>;

  const days = [7, 30, 90].includes(Number(params.days)) ? Number(params.days) : 30;
  const from = new Date();
  from.setHours(0, 0, 0, 0);
  from.setDate(from.getDate() - (days - 1));
  const to = new Date();

  const [summary, rows] = await Promise.all([
    profitSummary(db, { actor, branchId: branch.id, from, to }),
    listExpenses(db, { actor, branchId: branch.id, from, to, limit: 200 }),
  ]);

  return (
    <ExpensesScreen
      branches={branches.map((entry) => ({ id: entry.id, name: entry.name }))}
      branchId={branch.id}
      days={days}
      currency="EGP"
      summary={summary}
      expenses={rows}
    />
  );
}
