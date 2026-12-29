import { requirePagePermission } from '@/server/auth/page';
import { getDb } from '@/db';
import { listBranchesForActor } from '@/server/services/branches';
import { branchReport } from '@/server/services/reports';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { formatMoney, formatQuantity } from '@/lib/ui/format';

export const dynamic = 'force-dynamic';

const RANGES = [1, 7, 30, 90] as const;

function ExportLink({ branchId, days, table, label }: { branchId: string; days: number; table: string; label: string }) {
  return (
    <a
      className="rounded-md border border-neutral-300 px-2 py-0.5 text-[11px] font-medium text-neutral-600"
      href={`/api/reports/export?branch=${branchId}&days=${days}&table=${table}`}
    >
      {label}
    </a>
  );
}

/**
 * Branch reporting, in the order a manager reads it: the headline money first, then
 * the shape of the period (by day, by hour), then what was sold, how it was paid,
 * what the stock gave up, and the shifts that carried it.
 */
export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; days?: string }>;
}) {
  const actor = await requirePagePermission('report:read');
  const db = getDb();
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
    translate(locale, key, params);

  const branches = await listBranchesForActor(db, actor);
  const params = await searchParams;
  const branch = branches.find((entry) => entry.id === params.branch) ?? branches[0];
  if (!branch) return <p className="text-sm text-neutral-500">{t('common.noBranch')}</p>;

  const days = Math.min(Math.max(params.days ? Number.parseInt(params.days, 10) || 14 : 14, 1), 90);
  const report = await branchReport(db, { actor, branchId: branch.id, days });
  const money = (minor: number) => formatMoney(minor, branch.currency);
  const summary = report.summary;
  const dayFormat = (day: string) =>
    new Date(`${day}T12:00:00`).toLocaleDateString(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', {
      day: '2-digit',
      month: 'short',
    });

  const change = report.previous && report.previous.grossMinor > 0
    ? ((summary.netMinor - report.previous.grossMinor) / report.previous.grossMinor) * 100
    : null;

  return (
    <div className="flex flex-col gap-3">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold leading-tight">{t('reports.title')}</h1>
          <p className="text-xs text-neutral-500">{t('reports.subtitle', { days: report.days })}</p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {RANGES.map((option) => (
            <a
              key={option}
              href={`/reports?branch=${branch.id}&days=${option}`}
              className={`rounded-lg border px-2.5 py-1 text-xs ${
                report.days === option
                  ? 'border-neutral-900 bg-neutral-900 text-white'
                  : 'border-neutral-300 bg-white text-neutral-700'
              }`}
            >
              {option === 1 ? t('dash.today') : t(daysKey(option), { count: option })}
            </a>
          ))}
          <span className="mx-1 h-4 w-px bg-neutral-200" />
          {branches.map((entry) => (
            <a
              key={entry.id}
              href={`/reports?branch=${entry.id}&days=${report.days}`}
              className={`rounded-lg border px-2.5 py-1 text-xs ${
                entry.id === branch.id
                  ? 'border-neutral-900 bg-neutral-900 text-white'
                  : 'border-neutral-300 bg-white text-neutral-700'
              }`}
            >
              {entry.name}
            </a>
          ))}
        </div>
      </header>

      <section className="rounded-xl border border-neutral-200 bg-white">
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-neutral-100 px-3 py-2">
          <h2 className="text-sm font-semibold">
            {t('reports.showing', { days: report.days, daysWord: t(daysKey(report.days), { count: report.days }) })}
          </h2>
          <p className="text-[11px] text-neutral-500">
            {change === null
              ? t('reports.noPrevious')
              : t('reports.vsPrevious', { value: `${change > 0 ? '+' : ''}${change.toFixed(1)}%` })}
          </p>
        </div>

        <div className="grid grid-cols-2 divide-neutral-100 sm:grid-cols-4 sm:divide-x sm:divide-x-reverse">
          <Metric label={t('reports.grossSales')} value={money(summary.grossMinor)} strong />
          <Metric label={t('reports.discounts')} value={money(summary.discountMinor)} />
          <Metric label={t('reports.tax')} value={money(summary.taxMinor)} />
          <Metric label={t('reports.service')} value={money(summary.serviceChargeMinor)} />
          <Metric label={t('reports.refunds')} value={money(summary.refundMinor)} />
          <Metric label={t('reports.collected')} value={money(summary.collectedMinor)} />
          <Metric
            label={t('reports.cashOut')}
            value={money(
              report.cashMovements.expensesMinor +
                report.cashMovements.withdrawalsMinor -
                report.cashMovements.depositsMinor,
            )}
          />
          <Metric label={t('reports.netSales')} value={money(summary.netMinor)} strong />
          <Metric label={t('reports.outstanding')} value={money(summary.outstandingMinor)} />
          <Metric label={t('reports.paidOrders')} value={String(summary.paidOrders)} />
          <Metric label={t('reports.avgTicket')} value={money(summary.averageOrderMinor)} />
          <Metric label={t('reports.itemsSold')} value={String(summary.itemsSold)} />
          <Metric label={t('reports.cancelled')} value={String(summary.cancelledCount)} />
        </div>

        <p className="border-t border-neutral-100 px-3 py-1.5 text-[11px] text-neutral-400">{t('reports.formula')}</p>
      </section>

      <section className="rounded-xl border border-neutral-200 bg-white p-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-semibold">{t('reports.daily')}</h2>
          <ExportLink branchId={branch.id} days={report.days} table="daily" label={t('reports.export')} />
        </div>
        {report.daily.length === 0 ? (
          <p className="py-8 text-center text-xs text-neutral-400">{t('reports.noData')}</p>
        ) : (
          <>
            <RevenueChart
              data={report.daily}
              money={money}
              labels={{
                first: dayFormat(report.daily[0].day),
                last: dayFormat(report.daily[report.daily.length - 1].day),
              }}
            />
            <details className="mt-2">
              <summary className="cursor-pointer text-[11px] text-neutral-500">{t('reports.tableView')}</summary>
              <table className="mt-1 w-full text-xs">
                <thead className="text-neutral-500">
                  <tr>
                    <th className="px-2 py-1 text-start font-medium">{t('reports.daily')}</th>
                    <th className="px-2 py-1 text-end font-medium">{t('reports.orders')}</th>
                    <th className="px-2 py-1 text-end font-medium">{t('reports.gross')}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.daily.map((row) => (
                    <tr key={row.day} className="border-t border-neutral-100">
                      <td className="px-2 py-1">
                        <bdi>{row.day}</bdi>
                      </td>
                      <td className="px-2 py-1 text-end tabular-nums">{row.orders}</td>
                      <td className="px-2 py-1 text-end tabular-nums">
                        <bdi>{money(row.grossMinor)}</bdi>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </>
        )}
      </section>

      <section className="rounded-xl border border-neutral-200 bg-white p-3">
        <h2 className="text-sm font-semibold">{t('reports.byHour')}</h2>
        <HourlyBars data={report.hourly} money={money} emptyLabel={t('reports.noData')} />
      </section>

      <div className="grid gap-3 lg:grid-cols-2">
        <section className="rounded-xl border border-neutral-200 bg-white">
          <div className="flex items-center justify-between gap-2 border-b border-neutral-100 px-3 py-2">
            <h2 className="text-sm font-semibold">{t('reports.productMix')}</h2>
            <ExportLink branchId={branch.id} days={report.days} table="products" label={t('reports.export')} />
          </div>
          <ul className="divide-y divide-neutral-100 text-sm">
            {report.productMix.length === 0 ? (
              <li className="px-3 py-6 text-center text-xs text-neutral-400">{t('reports.noData')}</li>
            ) : null}
            {report.productMix.map((row, index) => (
              <li key={row.productId} className="flex items-center gap-2 px-3 py-1.5">
                <span className="w-4 text-[11px] tabular-nums text-neutral-400">{index + 1}</span>
                <span className="flex-1 truncate">{row.name}</span>
                <span className="text-[11px] tabular-nums text-neutral-500">
                  ×{row.quantity}
                </span>
                <bdi className="w-24 text-end text-xs tabular-nums text-neutral-600">{money(row.grossMinor)}</bdi>
              </li>
            ))}
          </ul>
        </section>

        <section className="rounded-xl border border-neutral-200 bg-white">
          <div className="flex items-center justify-between gap-2 border-b border-neutral-100 px-3 py-2">
            <h2 className="text-sm font-semibold">{t('reports.payments')}</h2>
            <ExportLink branchId={branch.id} days={report.days} table="payments" label={t('reports.export')} />
          </div>
          <ul className="divide-y divide-neutral-100 text-sm">
            {report.paymentMix.length === 0 ? (
              <li className="px-3 py-6 text-center text-xs text-neutral-400">{t('reports.noData')}</li>
            ) : null}
            {report.paymentMix.map((row) => (
              <li key={row.method} className="flex items-center justify-between gap-3 px-3 py-1.5">
                <span>{t(`payment.${row.method}` as 'payment.CASH')}</span>
                <bdi className="tabular-nums">{money(row.amountMinor)}</bdi>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="rounded-xl border border-neutral-200 bg-white">
        <div className="flex items-center justify-between gap-2 border-b border-neutral-100 px-3 py-2">
          <h2 className="text-sm font-semibold">{t('reports.stockUsage')}</h2>
          <ExportLink branchId={branch.id} days={report.days} table="stock" label={t('reports.export')} />
        </div>
        {report.stockUsage.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs text-neutral-400">{t('reports.noData')}</p>
        ) : (
          <ul className="grid divide-y divide-neutral-100 sm:grid-cols-2 sm:divide-y-0">
            {report.stockUsage.map((row) => (
              <li key={row.itemId} className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm">
                <span className="truncate">{row.name}</span>
                <span className="text-[11px] text-neutral-500">
                  <bdi>
                    {formatQuantity(row.consumedMilli, row.unit, {
                      gram: t('unit.gram'),
                      kilogram: t('unit.kilogram'),
                      millilitre: t('unit.millilitre'),
                      litre: t('unit.litre'),
                      piece: t('unit.piece'),
                    })}
                  </bdi>
                  {row.wastageMilli > 0 ? (
                    <>
                      {' · '}
                      {t('reports.wastage')}:{' '}
                      <bdi>
                        {formatQuantity(row.wastageMilli, row.unit, {
                          gram: t('unit.gram'),
                          kilogram: t('unit.kilogram'),
                          millilitre: t('unit.millilitre'),
                          litre: t('unit.litre'),
                          piece: t('unit.piece'),
                        })}
                      </bdi>
                    </>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-xl border border-neutral-200 bg-white">
        <div className="flex items-center justify-between gap-2 border-b border-neutral-100 px-3 py-2">
          <h2 className="text-sm font-semibold">{t('reports.shifts')}</h2>
          <ExportLink branchId={branch.id} days={report.days} table="shifts" label={t('reports.export')} />
        </div>
        <table className="w-full text-sm">
          <thead className="text-[11px] text-neutral-500">
            <tr>
              <th className="px-3 py-1.5 text-start font-medium">{t('reports.opened')}</th>
              <th className="px-3 py-1.5 text-start font-medium">{t('reports.closed')}</th>
              <th className="px-3 py-1.5 text-end font-medium">{t('reports.expected')}</th>
              <th className="px-3 py-1.5 text-end font-medium">{t('reports.counted')}</th>
              <th className="px-3 py-1.5 text-end font-medium">{t('reports.variance')}</th>
            </tr>
          </thead>
          <tbody>
            {report.shifts.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-xs text-neutral-400">
                  {t('reports.noData')}
                </td>
              </tr>
            ) : null}
            {report.shifts.map((row) => (
              <tr key={row.id} className="border-t border-neutral-100">
                <td className="px-3 py-1.5">
                  <bdi>{new Date(row.openedAt).toLocaleString(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB')}</bdi>
                </td>
                <td className="px-3 py-1.5">
                  {row.closedAt ? (
                    <bdi>
                      {new Date(row.closedAt).toLocaleTimeString(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </bdi>
                  ) : (
                    t('reports.open')
                  )}
                </td>
                <td className="px-3 py-1.5 text-end tabular-nums">
                  {row.expectedCashMinor === null ? '—' : money(row.expectedCashMinor)}
                </td>
                <td className="px-3 py-1.5 text-end tabular-nums">
                  {row.countedCashMinor === null ? '—' : money(row.countedCashMinor)}
                </td>
                <td className="px-3 py-1.5 text-end tabular-nums">
                  {row.varianceMinor === null ? '—' : money(row.varianceMinor)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

/** Arabic counts days by number: three to ten take the plural, the rest the singular. */
function daysKey(count: number): 'dash.daysFew' | 'dash.daysMany' {
  return count >= 3 && count <= 10 ? 'dash.daysFew' : 'dash.daysMany';
}

function Metric({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="px-3 py-2">
      <p className="text-[11px] text-neutral-500">{label}</p>
      <p className={`mt-0.5 tabular-nums ${strong ? 'text-lg font-semibold' : 'text-base'}`}>
        <bdi>{value}</bdi>
      </p>
    </div>
  );
}

/**
 * Revenue by day as an area. Drawn here rather than in a chart library: the app
 * ships none, and one series needs a path, not a dependency.
 */
function RevenueChart({
  data,
  money,
  labels,
}: {
  data: { day: string; orders: number; grossMinor: number }[];
  money: (minor: number) => string;
  labels: { first: string; last: string };
}) {
  const max = Math.max(...data.map((row) => row.grossMinor), 1);
  const y = (minor: number) => 28 - (minor / max) * 26;
  // One day is a level, not a slope: a single point would draw a peak to nowhere.
  const points =
    data.length === 1
      ? [`0,${y(data[0].grossMinor).toFixed(2)}`, `100,${y(data[0].grossMinor).toFixed(2)}`]
      : data.map((row, index) => {
          const x = (index * 100) / (data.length - 1);
          return `${x.toFixed(2)},${y(row.grossMinor).toFixed(2)}`;
        });
  const line = `M ${points.join(' L ')}`;
  const area = `${line} L 100,30 L 0,30 Z`;

  return (
    <div className="mt-2">
      <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="h-36 w-full text-neutral-900" role="img">
        <path d={area} fill="currentColor" opacity="0.08" />
        <path
          d={line}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
          strokeLinejoin="round"
        />
      </svg>
      <div className="mt-1 flex justify-between text-[10px] text-neutral-400">
        <span>
          <bdi>{labels.first}</bdi>
        </span>
        <span className="tabular-nums">
          {money(Math.max(...data.map((row) => row.grossMinor), 0))}
        </span>
        <span>
          <bdi>{labels.last}</bdi>
        </span>
      </div>
    </div>
  );
}

function HourlyBars({
  data,
  money,
  emptyLabel,
}: {
  data: { hour: number; orders: number; grossMinor: number }[];
  money: (minor: number) => string;
  emptyLabel: string;
}) {
  const peak = Math.max(...data.map((row) => row.grossMinor), 0);
  if (peak === 0) return <p className="py-8 text-center text-xs text-neutral-400">{emptyLabel}</p>;
  return (
    <div className="mt-2">
      <div className="flex h-28 items-end gap-[3px]" dir="ltr">
        {data.map((row) => (
          <div
            key={row.hour}
            className="flex-1"
            style={{ height: `${Math.max(row.grossMinor > 0 ? 6 : 2, (row.grossMinor / peak) * 100)}%` }}
            title={`${String(row.hour).padStart(2, '0')}:00 · ${row.orders} · ${money(row.grossMinor)}`}
          >
            <div className={`size-full rounded-t ${row.grossMinor > 0 ? 'bg-neutral-900' : 'bg-neutral-100'}`} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10px] tabular-nums text-neutral-400" dir="ltr">
        {[0, 6, 12, 18, 23].map((hour) => (
          <span key={hour}>{String(hour).padStart(2, '0')}</span>
        ))}
      </div>
    </div>
  );
}
