import Link from 'next/link';
import { getDb } from '@/db';
import { requirePagePermission } from '@/server/auth/page';
import { listBranchesForActor } from '@/server/services/branches';
import { collectAlerts } from '@/server/services/alerts';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { formatMoney } from '@/lib/ui/format';

export const dynamic = 'force-dynamic';

/**
 * What needs a person today.
 *
 * One list, most serious first, each row pointing at the record behind it. Nothing
 * here is typed in by hand: every row is read from the drawer, the stock, the orders,
 * the delivery log or the backup stamp, so an empty list means the records agree.
 */
export default async function AlertsPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const actor = await requirePagePermission('report:read');
  const db = getDb();
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const params = await searchParams;

  const branches = await listBranchesForActor(db, actor);
  const branch = branches.find((entry) => entry.id === params.branch) ?? branches[0];
  if (!branch) return <p className="text-sm text-neutral-500">{t('common.noBranch')}</p>;

  const alerts = await collectAlerts(db, { actor, branchId: branch.id });
  const counts = {
    HIGH: alerts.filter((alert) => alert.severity === 'HIGH').length,
    MEDIUM: alerts.filter((alert) => alert.severity === 'MEDIUM').length,
    LOW: alerts.filter((alert) => alert.severity === 'LOW').length,
  };

  const tone: Record<string, string> = {
    HIGH: 'border-red-200 bg-red-50',
    MEDIUM: 'border-amber-200 bg-amber-50',
    LOW: 'border-neutral-200',
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('alerts.title')}</h1>
          <p className="text-sm text-neutral-500">{t('alerts.subtitle')}</p>
        </div>
        <div className="flex items-center gap-2 text-sm">
          {branches.length > 1 ? (
            <select
              className="rounded-md border border-neutral-300 px-3 py-2"
              defaultValue={branch.id}
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              onChange={undefined}
              disabled
            >
              {branches.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.name}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-neutral-500">{branch.name}</span>
          )}
          <span className="rounded-full bg-red-100 px-2 py-1 text-xs text-red-700">
            {counts.HIGH} {t('alerts.high')}
          </span>
          <span className="rounded-full bg-amber-100 px-2 py-1 text-xs text-amber-700">
            {counts.MEDIUM} {t('alerts.medium')}
          </span>
          <span className="rounded-full bg-neutral-100 px-2 py-1 text-xs text-neutral-700">
            {counts.LOW} {t('alerts.low')}
          </span>
        </div>
      </div>

      {alerts.length === 0 ? (
        <p className="rounded-lg border border-neutral-200 p-6 text-center text-sm text-neutral-500">
          {t('alerts.empty')}
        </p>
      ) : (
        <ul className="space-y-2">
          {alerts.map((alert) => (
            <li key={alert.id} className={`rounded-lg border p-3 ${tone[alert.severity]}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <Link href={alert.href} className="text-sm font-medium underline-offset-2 hover:underline">
                  {t(alert.titleKey as Parameters<typeof t>[0])}
                </Link>
                <span className="text-xs text-neutral-500" dir="ltr">
                  {alert.at ? alert.at.slice(0, 16).replace('T', ' ') : t('alerts.noTime')}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-neutral-600">
                {alert.detail ? <span>{alert.detail}</span> : null}
                {typeof alert.amountMinor === 'number' ? (
                  <span dir="ltr" className="font-medium">
                    {formatMoney(alert.amountMinor, 'EGP')}
                  </span>
                ) : null}
                <Link href={alert.href} className="text-neutral-500 underline underline-offset-2">
                  {t('alerts.open')}
                </Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
