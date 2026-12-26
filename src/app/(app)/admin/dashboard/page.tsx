import { getDb } from '@/db';
import { requirePagePermission } from '@/server/auth/page';
import { listBranchesForActor } from '@/server/services/branches';
import { getOwnerDashboard } from '@/server/services/owner-dashboard';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { formatMoney } from '@/lib/ui/format';

export const dynamic = 'force-dynamic';

/**
 * The owner's dashboard: today, at a glance.
 *
 * Each figure links to the screen that lists the rows it was made of, so a number
 * that looks wrong can be opened rather than argued with. Sales, collected and
 * net are kept apart on purpose - a day can sell a lot and collect little.
 */
export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; days?: string }>;
}) {
  const actor = await requirePagePermission('report:read');
  const db = getDb();
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const params = await searchParams;

  const branches = await listBranchesForActor(db, actor);
  const branch = branches.find((entry) => entry.id === params.branch) ?? branches[0];
  if (!branch) return <p className="text-sm text-neutral-500">{t('common.noBranch')}</p>;

  const days = Math.min(Math.max(Number.parseInt(params.days ?? '1', 10) || 1, 1), 90);
  const data = await getOwnerDashboard(db, { actor, branchId: branch.id, days });
  const money = (minor: number) => formatMoney(minor, branch.currency);
  const link = `/admin/orders?branch=${branch.id}`;

  return (
    <main className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">{t('dash.title')}</h1>
          <p className="text-sm text-neutral-500">{t('dash.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {[1, 7, 30].map((option) => (
            <a
              key={option}
              href={`/admin/dashboard?branch=${branch.id}&days=${option}`}
              className={`rounded-lg border px-3 py-1.5 text-sm ${
                days === option ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300'
              }`}
            >
              {option === 1 ? t('dash.today') : t('dash.days').replace('{count}', String(option))}
            </a>
          ))}
          {branches.map((entry) => (
            <a
              key={entry.id}
              href={`/admin/dashboard?branch=${entry.id}&days=${days}`}
              className={`rounded-lg border px-3 py-1.5 text-sm ${
                entry.id === branch.id ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300'
              }`}
            >
              {entry.name}
            </a>
          ))}
        </div>
      </header>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card label={t('dash.sales')} value={money(data.salesMinor)} href={link} hint={t('dash.salesHint')} />
        <Card label={t('dash.collected')} value={money(data.collectedMinor)} href={link} hint={t('dash.collectedHint')} />
        <Card label={t('dash.net')} value={money(data.collectedMinor - data.refundedMinor)} href={link} hint={t('dash.netHint')} />
        <Card label={t('dash.average')} value={money(data.averageOrderMinor)} href={link} hint={t('dash.averageHint')} />
        <Card label={t('dash.orders')} value={String(data.orderCount)} href={link} hint={t('dash.ordersHint')} />
        <Card label={t('dash.cancelled')} value={String(data.cancelledCount)} href={`${link}&status=CANCELLED`} hint={t('dash.cancelledHint')} />
        <Card label={t('dash.discounts')} value={money(data.discountMinor)} href={link} hint={t('dash.discountsHint')} />
        <Card label={t('dash.refunds')} value={money(data.refundedMinor)} href={`/admin/refunds?branch=${branch.id}`} hint={t('dash.refundsHint')} />
        <Card label={t('dash.expenses')} value={money(data.expensesMinor)} href={`/admin/shifts?branch=${branch.id}`} hint={t('dash.expensesHint')} />
        <Card label={t('dash.unpaid')} value={money(data.unpaidMinor)} href={`${link}&status=SUBMITTED`} hint={t('dash.unpaidHint')} />
        <Card label={t('dash.variance')} value={money(data.varianceMinor)} href={`/admin/shifts?branch=${branch.id}`} hint={t('dash.varianceHint')} />
        <Card label={t('dash.lowStock')} value={String(data.lowStockCount)} href={`/admin?branch=${branch.id}`} hint={t('dash.lowStockHint')} />
      </section>

      <section className="grid gap-3 md:grid-cols-2">
        <div className="rounded-xl border border-neutral-200 bg-white p-3">
          <h2 className="text-sm font-semibold">{t('dash.byMethod')}</h2>
          <ul className="mt-2 divide-y divide-neutral-100 text-sm">
            {data.byMethod.length === 0 ? (
              <li className="py-2 text-neutral-500">{t('dash.noPayments')}</li>
            ) : (
              data.byMethod.map((row) => (
                <li key={row.method} className="flex justify-between py-1.5">
                  <span>{t(`payment.${row.method}` as 'payment.CASH')}</span>
                  <bdi>{money(row.amountMinor)}</bdi>
                </li>
              ))
            )}
          </ul>
        </div>

        <div className="rounded-xl border border-neutral-200 bg-white p-3">
          <h2 className="text-sm font-semibold">{t('dash.attention')}</h2>
          <ul className="mt-2 flex flex-col gap-2 text-sm">
            <li className="flex justify-between">
              <span>{t('dash.overdue')}</span>
              <a className="underline" href={`/kitchen`}>
                {data.overdueCount}
              </a>
            </li>
            <li className="flex justify-between">
              <span>{t('dash.openShifts')}</span>
              <a className="underline" href={`/admin/shifts?branch=${branch.id}`}>
                {data.openShiftCount}
              </a>
            </li>
            <li className="flex justify-between">
              <span>{t('dash.closedShifts')}</span>
              <a className="underline" href={`/admin/shifts?branch=${branch.id}`}>
                {data.closedShiftCount}
              </a>
            </li>
            <li className="flex justify-between">
              <span>{t('dash.lowStock')}</span>
              <a className="underline" href={`/admin?branch=${branch.id}`}>
                {data.lowStockCount}
              </a>
            </li>
          </ul>
        </div>
      </section>
    </main>
  );
}

function Card({ label, value, href, hint }: { label: string; value: string; href: string; hint: string }) {
  return (
    <a href={href} className="rounded-xl border border-neutral-200 bg-white p-3 transition hover:border-neutral-400">
      <p className="text-xs text-neutral-500">{label}</p>
      <p className="mt-1 text-xl font-semibold">
        <bdi>{value}</bdi>
      </p>
      <p className="mt-1 text-[11px] text-neutral-400">{hint}</p>
    </a>
  );
}
