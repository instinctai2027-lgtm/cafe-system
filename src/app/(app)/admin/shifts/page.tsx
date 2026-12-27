import { getDb } from '@/db';
import { requirePagePermission } from '@/server/auth/page';
import { listBranchesForActor } from '@/server/services/branches';
import { listAdminShifts } from '@/server/services/admin-shifts';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { formatMoney } from '@/lib/ui/format';

export const dynamic = 'force-dynamic';

/**
 * The cash register for the manager.
 *
 * One row per shift: who opened it, the float, what the till says should be in the
 * drawer, what was counted, and the difference with the reason somebody wrote for
 * it. The movements that produced the number are listed underneath, because that is
 * the only way a difference can be argued with.
 */
export default async function ShiftsPage({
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

  const shifts = await listAdminShifts(db, { actor, branchId: branch.id });
  const currency = branch.currency;

  return (
    <main className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">{t('shifts.title')}</h1>
          <p className="text-sm text-neutral-500">{t('shifts.subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {branches.map((entry) => (
            <a
              key={entry.id}
              href={`/admin/shifts?branch=${entry.id}`}
              className={`rounded-lg border px-3 py-1.5 text-sm ${
                entry.id === branch.id ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300'
              }`}
            >
              {entry.name}
            </a>
          ))}
        </div>
      </header>

      {shifts.length === 0 ? (
        <p className="rounded-xl border border-neutral-200 bg-white p-4 text-sm text-neutral-500">
          {t('shifts.none')}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {shifts.map((shift) => (
            <li key={shift.id} className="rounded-xl border border-neutral-200 bg-white p-3">
              <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                  <span className="font-semibold">{shift.cashierName}</span>
                  <span className="text-neutral-500">
                    <bdi>
                      {new Date(shift.openedAt).toLocaleString('en-GB', {
                        day: '2-digit',
                        month: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </bdi>
                    {shift.closedAt ? (
                      <>
                        {' — '}
                        <bdi>
                          {new Date(shift.closedAt).toLocaleTimeString('en-GB', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </bdi>
                      </>
                    ) : (
                      ` · ${t('shifts.openNow')}`
                    )}
                  </span>
                </div>
                <div className="flex flex-wrap items-baseline gap-4">
                  <span>
                    {t('shifts.expected')}: <bdi className="font-medium">{formatMoney(shift.expectedCashMinor, currency)}</bdi>
                  </span>
                  <span>
                    {t('shifts.counted')}:{' '}
                    <bdi>{shift.countedCashMinor === null ? '—' : formatMoney(shift.countedCashMinor, currency)}</bdi>
                  </span>
                  <span className={shift.varianceMinor ? 'text-red-700' : 'text-neutral-600'}>
                    {t('shifts.variance')}:{' '}
                    <bdi>{shift.varianceMinor === null ? '—' : formatMoney(shift.varianceMinor, currency)}</bdi>
                  </span>
                </div>
              </div>

              {shift.varianceReason ? (
                <p className="mt-1 text-xs text-neutral-600">
                  {t('shifts.reason')}: {shift.varianceReason}
                </p>
              ) : null}

              {shift.movements.length > 0 ? (
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs text-neutral-500">
                    {t('shifts.movements')} ({shift.movements.length})
                  </summary>
                  <ul className="mt-1 divide-y divide-neutral-100 text-xs">
                    {shift.movements.map((movement, index) => (
                      <li key={`${movement.createdAt}-${index}`} className="flex justify-between gap-3 py-1">
                        <span>
                          {movement.kind === 'EXPENSE'
                            ? t('cashier.movementExpense')
                            : movement.kind === 'WITHDRAWAL'
                              ? t('cashier.movementWithdrawal')
                              : t('cashier.movementDeposit')}{' '}
                          · {movement.reason} ·{' '}
                          {new Date(movement.createdAt).toLocaleTimeString('en-GB', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                        <bdi className={movement.kind === 'DEPOSIT' ? 'text-green-700' : 'text-red-700'}>
                          {movement.kind === 'DEPOSIT' ? '+' : '−'}
                          {formatMoney(movement.amountMinor, currency)}
                        </bdi>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
