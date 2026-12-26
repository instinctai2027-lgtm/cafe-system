import { requirePagePermission } from '@/server/auth/page';
import { getDb } from '@/db';
import { listBranchesForActor } from '@/server/services/branches';
import { branchReport } from '@/server/services/reports';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { formatMoney, formatQuantity } from '@/lib/ui/format';

export const dynamic = 'force-dynamic';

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

  const days = params.days ? Number.parseInt(params.days, 10) : 14;
  const report = await branchReport(db, { actor, branchId: branch.id, days });

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('reports.title')}</h1>
          <p className="text-sm text-neutral-500">{t('reports.subtitle', { days: report.days })}</p>
        </div>
        <div className="flex gap-2 text-sm">
          {branches.map((entry) => (
            <a
              key={entry.id}
              href={`/reports?branch=${entry.id}&days=${report.days}`}
              className={`rounded-md px-2.5 py-1.5 text-xs font-medium ${
                entry.id === branch.id ? 'bg-neutral-900 text-white' : 'bg-white ring-1 ring-neutral-200'
              }`}
            >
              {entry.name}
            </a>
          ))}
        </div>
      </header>

      <section className="grid gap-3 sm:grid-cols-3">
        <Stat label={t('reports.orders')} value={String(report.totals.orders)} />
        <Stat label={t('reports.gross')} value=<bdi>{formatMoney(report.totals.grossMinor, branch.currency)}</bdi> />
        <Stat label={t('reports.average')} value=<bdi>{formatMoney(report.totals.averageOrderMinor, branch.currency)}</bdi> />
      </section>

      <section className="rounded-xl border border-neutral-200 bg-white">
        <div className="flex items-center justify-between gap-2 border-b border-neutral-100 px-3 py-2">
          <h2 className="text-sm font-semibold">{t('reports.daily')}</h2>
          <ExportLink branchId={branch.id} days={report.days} table="daily" label={t('reports.export')} />
        </div>
        {report.daily.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-neutral-400">{t('reports.noData')}</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-xs text-neutral-500">
              <tr>
                <th className="px-3 py-1.5 text-start font-medium">{t('reports.daily')}</th>
                <th className="px-3 py-1.5 text-end font-medium">{t('reports.orders')}</th>
                <th className="px-3 py-1.5 text-end font-medium">{t('reports.gross')}</th>
              </tr>
            </thead>
            <tbody>
              {report.daily.map((row) => (
                <tr key={row.day} className="border-t border-neutral-100">
                  <td className="px-3 py-1.5"><bdi>{row.day}</bdi></td>
                  <td className="px-3 py-1.5 text-end">{row.orders}</td>
                  <td className="px-3 py-1.5 text-end"><bdi>{formatMoney(row.grossMinor, branch.currency)}</bdi></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-neutral-200 bg-white">
          <div className="flex items-center justify-between gap-2 border-b border-neutral-100 px-3 py-2">
            <h2 className="text-sm font-semibold">{t('reports.productMix')}</h2>
            <ExportLink branchId={branch.id} days={report.days} table="products" label={t('reports.export')} />
          </div>
          <ul className="divide-y divide-neutral-100 text-sm">
            {report.productMix.length === 0 ? (
              <li className="px-3 py-6 text-center text-neutral-400">{t('reports.noData')}</li>
            ) : null}
            {report.productMix.map((row) => (
              <li key={row.productId} className="flex items-center justify-between gap-3 px-3 py-1.5">
                <span>{row.name}</span>
                <span className="text-xs text-neutral-500">
                  {row.quantity} {t('reports.quantity')} · <bdi>{formatMoney(row.grossMinor, branch.currency)}</bdi>
                </span>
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
              <li className="px-3 py-6 text-center text-neutral-400">{t('reports.noData')}</li>
            ) : null}
            {report.paymentMix.map((row) => (
              <li key={row.method} className="flex items-center justify-between gap-3 px-3 py-1.5">
                <span>{row.method}</span>
                <span><bdi>{formatMoney(row.amountMinor, branch.currency)}</bdi></span>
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
          <p className="px-3 py-6 text-center text-sm text-neutral-400">{t('reports.noData')}</p>
        ) : (
          <ul className="divide-y divide-neutral-100">
            {report.stockUsage.map((row) => (
              <li key={row.itemId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-sm">
                <span className="font-medium">{row.name}</span>
                <span className="text-xs text-neutral-500">
                  {t('reports.consumed')}:{' '}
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
          <thead className="text-xs text-neutral-500">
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
                <td colSpan={5} className="px-3 py-6 text-center text-neutral-400">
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
                <td className="px-3 py-1.5 text-end">
                  {row.expectedCashMinor === null ? '—' : formatMoney(row.expectedCashMinor, branch.currency)}
                </td>
                <td className="px-3 py-1.5 text-end">
                  {row.countedCashMinor === null ? '—' : formatMoney(row.countedCashMinor, branch.currency)}
                </td>
                <td className="px-3 py-1.5 text-end">
                  {row.varianceMinor === null ? '—' : formatMoney(row.varianceMinor, branch.currency)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4">
      <p className="text-xs uppercase tracking-wide text-neutral-500">{label}</p>
      <p className="mt-1 text-xl font-semibold">{value}</p>
    </div>
  );
}
