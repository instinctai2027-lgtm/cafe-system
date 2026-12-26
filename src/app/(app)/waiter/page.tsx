import Link from 'next/link';
import { FreeTableButton } from '@/components/free-table-button';
import { requirePagePermission } from '@/server/auth/page';
import { getDb } from '@/db';
import { listBranchesForActor } from '@/server/services/branches';
import { listTables } from '@/server/services/tables';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';

export const dynamic = 'force-dynamic';

const STATUS_TONE: Record<string, string> = {
  AVAILABLE: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  OCCUPIED: 'bg-amber-50 text-amber-800 ring-amber-200',
  RESERVED: 'bg-sky-50 text-sky-700 ring-sky-200',
  CLEANING: 'bg-neutral-100 text-neutral-600 ring-neutral-200',
};

export default async function WaiterFloorPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const actor = await requirePagePermission('order:create');
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
    translate(locale, key, params);
  const db = getDb();
  const branches = await listBranchesForActor(db, actor);
  const requested = (await searchParams).branch;
  const branch = branches.find((entry) => entry.id === requested) ?? branches[0];

  if (!branch || !actor.tenantId) {
    return <p className="text-sm text-neutral-500">No branch is assigned to this account yet.</p>;
  }

  if (branch.serviceMode === 'SELF_SERVICE') {
    // This branch serves from the counter. The floor is not the workflow here, so
    // the screen says so instead of offering tables that nobody is serving.
    return (
      <div className="flex flex-col gap-2 rounded-xl border border-neutral-200 bg-white p-4">
        <h1 className="text-lg font-semibold">{t('waiter.selfServiceTitle')}</h1>
        <p className="text-sm text-neutral-600">{t('waiter.selfServiceBody')}</p>
        <Link href={`/cashier?branch=${branch.id}`} className="text-sm underline">
          {t('waiter.goToTill')}
        </Link>
      </div>
    );
  }

  const tables = await listTables(db, { tenantId: actor.tenantId, branchId: branch.id });
  const floors = [...new Set(tables.map((table) => table.floor ?? '—'))];

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('waiter.title')}</h1>
          <p className="text-sm text-neutral-500">{t('waiter.pickTable')}</p>
        </div>
        {branches.length > 1 ? (
          <div className="flex gap-1">
            {branches.map((entry) => (
              <Link
                key={entry.id}
                href={`/waiter?branch=${entry.id}`}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium ${
                  entry.id === branch.id ? 'bg-neutral-900 text-white' : 'bg-white ring-1 ring-neutral-200'
                }`}
              >
                {entry.name}
              </Link>
            ))}
          </div>
        ) : null}
      </div>

      {floors.map((floor) => (
        <section key={floor} className="flex flex-col gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-500">{floor}</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {tables
              .filter((table) => (table.floor ?? '—') === floor)
              .map((table) => (
                <Link
                  key={table.id}
                  href={`/waiter/${table.id}?branch=${branch.id}`}
                  className="flex flex-col gap-2 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm transition hover:border-neutral-900"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-lg font-semibold">
                      <bdi>{table.tableNumber}</bdi>
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${
                          STATUS_TONE[table.status] ?? 'bg-neutral-100 text-neutral-600 ring-neutral-200'
                        }`}
                      >
                        {table.status === 'AVAILABLE'
                          ? t('waiter.tableFree')
                          : table.status === 'OCCUPIED'
                            ? t('waiter.tableBusy')
                            : table.status}
                      </span>
                      {table.status !== 'AVAILABLE' ? (
                        <FreeTableButton tableId={table.id} tableNumber={table.tableNumber} currency={branch.currency} />
                      ) : null}
                    </span>
                  </div>
                  <span className="text-xs text-neutral-500">
                    {table.zone ?? floor} · {t('waiter.seats', { count: table.capacity })}
                  </span>
                </Link>
              ))}
          </div>
        </section>
      ))}

      <Link
        href={`/waiter/takeaway?branch=${branch.id}`}
        className="w-fit rounded-xl border border-dashed border-neutral-400 px-4 py-3 text-sm font-medium"
      >
        {t('waiter.takeaway')}
      </Link>
    </div>
  );
}
