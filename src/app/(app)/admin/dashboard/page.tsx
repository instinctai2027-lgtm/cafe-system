import { getDb } from '@/db';
import { requirePagePermission } from '@/server/auth/page';
import { listBranchesForActor } from '@/server/services/branches';
import { getOwnerDashboard } from '@/server/services/owner-dashboard';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { formatMoney, formatTime } from '@/lib/ui/format';
import { floorLabel } from '@/lib/i18n/floor';
import { LiveRefresh } from '@/components/live-refresh';

export const dynamic = 'force-dynamic';

/**
 * The owner's dashboard: today, on one screen.
 *
 * Laid out the way a shift is read - what came in, what is being made, what sold,
 * which tables are busy, what is in the drawer - so the whole day is one glance
 * instead of a scroll. Each figure still opens the rows it was made of, and sales,
 * collected and net are kept apart on purpose: a day can sell a lot and collect
 * little.
 */
export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; days?: string }>;
}) {
  const actor = await requirePagePermission('report:read');
  const db = getDb();
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
    translate(locale, key, params);
  const params = await searchParams;

  const branches = await listBranchesForActor(db, actor);
  const branch = branches.find((entry) => entry.id === params.branch) ?? branches[0];
  if (!branch) return <p className="text-sm text-neutral-500">{t('common.noBranch')}</p>;

  const days = Math.min(Math.max(Number.parseInt(params.days ?? '1', 10) || 1, 1), 90);
  const data = await getOwnerDashboard(db, { actor, branchId: branch.id, days });
  const money = (minor: number) => formatMoney(minor, branch.currency);
  const link = `/admin/orders?branch=${branch.id}`;
  const dayLabel = new Date().toLocaleDateString(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', {
    weekday: 'long',
    day: '2-digit',
    month: 'short',
  });

  const occupied = data.tables.filter((table) => table.status === 'OCCUPIED').length;
  const netSalesMinor = data.salesMinor - data.refundedMinor;

  return (
    <main className="flex flex-col gap-3">
      <LiveRefresh branchId={branch.id} />

      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold leading-tight">{t('dash.title')}</h1>
          <p className="text-xs text-neutral-500">
            <bdi>{dayLabel}</bdi>
            {' · '}
            {branch.name}
            {' · '}
            <span className="inline-flex items-center gap-1">
              <span className="inline-block size-1.5 rounded-full bg-emerald-500" />
              {t('dash.live')}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {[1, 7, 30].map((option) => (
            <Chip
              key={option}
              href={`/admin/dashboard?branch=${branch.id}&days=${option}`}
              active={days === option}
              label={option === 1 ? t('dash.today') : t(daysKey(option), { count: option })}
            />
          ))}
          <span className="mx-1 h-4 w-px bg-neutral-200" />
          {branches.map((entry) => (
            <Chip
              key={entry.id}
              href={`/admin/dashboard?branch=${entry.id}&days=${days}`}
              active={entry.id === branch.id}
              label={entry.name}
            />
          ))}
        </div>
      </header>

      <section className="grid gap-3 lg:grid-cols-12">
        <a
          href={link}
          className="flex flex-col justify-between rounded-xl bg-neutral-900 p-4 text-white transition hover:bg-neutral-800 lg:col-span-4"
        >
          <p className="text-[11px] uppercase tracking-wide text-neutral-400">{t('dash.net')}</p>
          <p className="mt-1 text-4xl font-semibold tabular-nums">
            <bdi>{money(netSalesMinor)}</bdi>
          </p>
          <p className="mt-2 text-[11px] text-neutral-400">
            {t('dash.netHint')}
            {data.refundedMinor > 0 ? (
              <>
                {' · '}
                <bdi>{money(data.refundedMinor)}</bdi>
              </>
            ) : null}
          </p>
        </a>

        <div className="grid grid-cols-3 gap-3 lg:col-span-8">
          <Tile label={t('dash.paidOrders')} value={String(data.orderCount)} href={link} />
          <Tile
            label={t('dash.average')}
            value={money(data.averageOrderMinor)}
            href={link}
            hint={t('dash.averageHint')}
          />
          <Tile
            label={t('dash.itemsSold')}
            value={String(data.itemsSold)}
            href={`/reports?branch=${branch.id}&days=${days}`}
          />
        </div>
      </section>

      <section className="grid grid-cols-2 gap-2 rounded-xl border border-neutral-200 bg-white p-2 sm:grid-cols-4">
        <Queue label={t('dash.queue.submitted')} count={data.queue.submitted} href="/kitchen" />
        <Queue label={t('dash.queue.inPrep')} count={data.queue.inPrep} href="/kitchen" />
        <Queue label={t('dash.queue.ready')} count={data.queue.ready} href="/kitchen" />
        <Queue
          label={t('dash.queue.overdue')}
          count={data.overdueCount}
          href={`${link}&status=SUBMITTED`}
          alert={data.overdueCount > 0}
        />
      </section>

      <section className="grid gap-3 lg:grid-cols-12">
        <div className="rounded-xl border border-neutral-200 bg-white p-3 lg:col-span-7">
          <div className="flex items-baseline justify-between">
            <h2 className="text-sm font-semibold">{t('dash.byHour')}</h2>
            <span className="text-[11px] text-neutral-400">{money(data.salesMinor)}</span>
          </div>
          <HourlyBars data={data.hourly} money={money} emptyLabel={t('reports.noData')} />
        </div>

        <div className="rounded-xl border border-neutral-200 bg-white p-3 lg:col-span-5">
          <div className="flex items-baseline justify-between">
            <h2 className="text-sm font-semibold">{t('dash.topProducts')}</h2>
            <a className="text-[11px] text-neutral-500 underline" href={`/reports?branch=${branch.id}&days=${days}`}>
              {t('reports.title')}
            </a>
          </div>
          {data.topProducts.length === 0 ? (
            <p className="py-6 text-center text-xs text-neutral-400">{t('dash.noProducts')}</p>
          ) : (
            <ol className="mt-1.5 divide-y divide-neutral-100">
              {data.topProducts.map((row, index) => (
                <li key={row.productId} className="flex items-center gap-2 py-1.5 text-sm">
                  <span className="w-4 text-[11px] tabular-nums text-neutral-400">{index + 1}</span>
                  <span className="flex-1 truncate">{row.name}</span>
                  <span className="text-[11px] tabular-nums text-neutral-500">×{row.quantity}</span>
                  <bdi className="w-24 text-end text-xs tabular-nums text-neutral-600">
                    {money(row.grossMinor)}
                  </bdi>
                </li>
              ))}
            </ol>
          )}
        </div>
      </section>

      <section className="grid gap-3 lg:grid-cols-12">
        <div className="rounded-xl border border-neutral-200 bg-white p-3 lg:col-span-5">
          <div className="flex items-baseline justify-between">
            <h2 className="text-sm font-semibold">{t('dash.tables')}</h2>
            <a className="text-[11px] text-neutral-500 underline" href="/admin/branches">
              {t('dash.tablesSummary', { occupied, total: data.tables.length })}
            </a>
          </div>
          {data.tables.length === 0 ? (
            <p className="py-6 text-center text-xs text-neutral-400">{t('dash.noTables')}</p>
          ) : (
            <div className="mt-2 grid grid-cols-4 gap-1.5 sm:grid-cols-6 lg:grid-cols-4 xl:grid-cols-5">
              {data.tables.map((table) => (
                <div
                  key={table.id}
                  title={`${floorLabel(table.floor, locale)} · ${t(`tableStatus.${table.status}` as 'tableStatus.AVAILABLE')}`}
                  className={`rounded-lg border px-1 py-1.5 text-center text-[11px] font-medium tabular-nums ${tableClass(table.status)}`}
                >
                  <bdi>{table.tableNumber}</bdi>
                </div>
              ))}
            </div>
          )}
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-neutral-500">
            {(['AVAILABLE', 'OCCUPIED', 'RESERVED', 'CLEANING'] as const).map((status) => (
              <span key={status} className="inline-flex items-center gap-1">
                <span className={`inline-block size-2 rounded-sm border ${tableClass(status)}`} />
                {t(`tableStatus.${status}` as 'tableStatus.AVAILABLE')}
              </span>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-neutral-200 bg-white p-3 lg:col-span-4">
          <h2 className="text-sm font-semibold">{t('dash.moneyToday')}</h2>
          <dl className="mt-1.5 flex flex-col gap-1 text-sm">
            <Row label={t('dash.gross')} value={money(data.grossMinor)} href={link} />
            <Row label={t('dash.discounts')} value={money(data.discountMinor)} href={link} />
            <Row label={t('dash.refunds')} value={money(data.refundedMinor)} href={`/admin/refunds?branch=${branch.id}`} />
            <Row label={t('dash.collected')} value={money(data.collectedMinor)} href={link} />
            <Row label={t('dash.expenses')} value={money(data.expensesMinor)} href={`/admin/expenses?branch=${branch.id}`} />
            <Row label={t('dash.withdrawals')} value={money(data.withdrawalsMinor)} href={`/admin/shifts?branch=${branch.id}`} />
          </dl>
          <div className="mt-2 border-t border-neutral-100 pt-2">
            {data.openShift ? (
              <>
                <p className="text-[11px] text-neutral-500">{t('dash.cashExpected')}</p>
                <p className="text-lg font-semibold tabular-nums">
                  <bdi>{money(data.openShift.expectedCashMinor)}</bdi>
                </p>
                <p className="text-[11px] text-neutral-500">
                  {data.openShift.cashierName}
                  {' · '}
                  {t('dash.since', { time: formatTime(data.openShift.openedAt) })}
                </p>
              </>
            ) : (
              <p className="text-[11px] text-neutral-500">{t('dash.noOpenShift')}</p>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-3 lg:col-span-3">
          <a
            href={`${link}&status=SUBMITTED`}
            className="rounded-xl border border-neutral-200 bg-white p-3 transition hover:border-neutral-400"
          >
            <p className="text-xs text-neutral-500">{t('dash.openBills')}</p>
            <p className="text-xl font-semibold tabular-nums">
              <bdi>{money(data.openBills.amountMinor)}</bdi>
            </p>
            <p className="text-[11px] text-neutral-500">{t('dash.openBillsHint', { count: data.openBills.count })}</p>
          </a>

          <div className="rounded-xl border border-neutral-200 bg-white p-3">
            <div className="flex items-baseline justify-between">
              <p className="text-xs font-semibold">{t('dash.shifts')}</p>
              <a className="text-[11px] text-neutral-500 underline" href={`/admin/shifts?branch=${branch.id}`}>
                {t('dash.openShifts')}
              </a>
            </div>
            <ul className="mt-1 flex flex-col gap-0.5 text-sm">
              <li className="flex justify-between">
                <span className="text-neutral-500">{t('dash.openShifts')}</span>
                <b className="tabular-nums">{data.openShiftCount}</b>
              </li>
              <li className="flex justify-between">
                <span className="text-neutral-500">{t('dash.closedShifts')}</span>
                <b className="tabular-nums">{data.closedShiftCount}</b>
              </li>
              <li className="flex justify-between">
                <span className="text-neutral-500">{t('dash.variance')}</span>
                <bdi className="tabular-nums">{money(data.varianceMinor)}</bdi>
              </li>
              <li className="flex justify-between">
                <a className="text-neutral-500 underline" href={`/admin/inventory?branch=${branch.id}`}>
                  {t('dash.lowStock')}
                </a>
                <b className="tabular-nums">{data.lowStockCount}</b>
              </li>
            </ul>
          </div>
        </div>
      </section>
    </main>
  );
}

/** Arabic counts days by number: three to ten take the plural, the rest the singular. */
function daysKey(count: number): 'dash.daysFew' | 'dash.daysMany' {
  return count >= 3 && count <= 10 ? 'dash.daysFew' : 'dash.daysMany';
}

function Chip({ href, active, label }: { href: string; active: boolean; label: string }) {
  return (
    <a
      href={href}
      className={`rounded-lg border px-2.5 py-1 text-xs ${
        active ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300 bg-white text-neutral-700'
      }`}
    >
      {label}
    </a>
  );
}

function Tile({ label, value, href, hint }: { label: string; value: string; href: string; hint?: string }) {
  return (
    <a
      href={href}
      className="flex flex-col justify-between rounded-xl border border-neutral-200 bg-white p-3 transition hover:border-neutral-400"
    >
      <p className="text-[11px] text-neutral-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">
        <bdi>{value}</bdi>
      </p>
      {hint ? <p className="text-[10px] text-neutral-400">{hint}</p> : null}
    </a>
  );
}

function Queue({
  label,
  count,
  href,
  alert,
}: {
  label: string;
  count: number;
  href: string;
  alert?: boolean;
}) {
  return (
    <a
      href={href}
      className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs ${
        alert ? 'bg-red-50 text-red-700' : 'bg-neutral-50 text-neutral-600'
      }`}
    >
      <span>{label}</span>
      <b className={`tabular-nums ${count > 0 ? '' : 'text-neutral-400'}`}>{count}</b>
    </a>
  );
}

function Row({ label, value, href }: { label: string; value: string; href: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <a className="text-neutral-500 underline decoration-neutral-200" href={href}>
        {label}
      </a>
      <bdi className="tabular-nums">{value}</bdi>
    </div>
  );
}

/** Bars are drawn in markup: the app ships no chart library, and a day is 24 of them. */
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
      <div className="flex h-24 items-end gap-[3px]" dir="ltr">
        {data.map((row) => (
          <div
            key={row.hour}
            className="group relative flex-1"
            style={{ height: `${Math.max(row.grossMinor > 0 ? 6 : 2, (row.grossMinor / peak) * 100)}%` }}
            title={`${String(row.hour).padStart(2, '0')}:00 · ${row.orders} · ${money(row.grossMinor)}`}
          >
            <div
              className={`size-full rounded-t ${row.grossMinor > 0 ? 'bg-neutral-900' : 'bg-neutral-100'}`}
            />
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

function tableClass(status: string): string {
  switch (status) {
    case 'OCCUPIED':
      return 'border-neutral-900 bg-neutral-900 text-white';
    case 'RESERVED':
      return 'border-amber-300 bg-amber-50 text-amber-800';
    case 'CLEANING':
      return 'border-sky-300 bg-sky-50 text-sky-800';
    case 'OUT_OF_SERVICE':
      return 'border-dashed border-neutral-300 bg-white text-neutral-400';
    default:
      return 'border-neutral-200 bg-white text-neutral-500';
  }
}
