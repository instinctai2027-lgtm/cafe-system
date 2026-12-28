import Link from 'next/link';
import { and, eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { branches as branchesTable, organizations } from '@/db/schema';
import { requirePagePermission } from '@/server/auth/page';
import { resolveTenantScope } from '@/server/auth/actor';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { BranchSettings, CreateBranchForm } from './branch-admin';
import { BrandLogo } from './brand-logo';
import { TablesAdmin } from './tables-admin';
import { CafeName } from './cafe-name';
import { listTables } from '@/server/services/tables';
import { getBrandLogo } from '@/server/services/brand';

export const dynamic = 'force-dynamic';

export default async function BranchesPage() {
  const actor = await requirePagePermission('admin:manage');
  const db = getDb();
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const tenantId = resolveTenantScope(actor, actor.tenantId);
  const logo = await getBrandLogo(db, tenantId);
  const orgRows = await db
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, tenantId))
    .limit(1);
  const orgName = orgRows[0]?.name ?? '';
  const rows = await db
    .select()
    .from(branchesTable)
    .where(and(eq(branchesTable.tenantId, tenantId)))
    .orderBy(branchesTable.name);

  const tablesByBranch = new Map<string, { id: string; tableNumber: string; floor: string; zone: string | null; capacity: number; status: string }[]>();
  for (const branch of rows) {
    tablesByBranch.set(branch.id, await listTables(db, { tenantId, branchId: branch.id }));
  }

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('branches.title')}</h1>
          <p className="text-sm text-neutral-500">{t('branches.subtitle')}</p>
        </div>
        <Link href="/admin" className="rounded-md border border-neutral-300 px-2.5 py-1.5 text-xs font-medium">
          {t('admin.title')}
        </Link>
      </header>

      <CafeName initial={orgName} />
      <BrandLogo initial={logo} />
      <CreateBranchForm locale={locale} />

      <section className="rounded-xl border border-neutral-200 bg-white">
        <ul className="divide-y divide-neutral-100">
          {rows.map((branch) => (
            <li key={branch.id}>
              <div className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                <div className="min-w-40 flex-1">
                  <p className="text-sm font-medium">{branch.name}</p>
                  <p className="text-xs text-neutral-500" dir="ltr">
                    {branch.code} · {branch.currency} · {branch.timezone}
                  </p>
                </div>
                <span className="text-xs text-neutral-500">
                  {t('branches.tax')}: <bdi>{percent(branch.taxRateBp)}%</bdi> · {t('branches.service')}:{' '}
                  <bdi>{percent(branch.serviceChargeBp)}%</bdi>
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] ${
                    branch.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
                  }`}
                >
                  {branch.isActive ? t('users.active') : t('users.inactive')}
                </span>
              </div>
              <BranchSettings
                locale={locale}
                branch={{
                  id: branch.id,
                  name: branch.name,
                  code: branch.code,
                  currency: branch.currency,
                  timezone: branch.timezone,
                  serviceChargeBp: branch.serviceChargeBp,
                  serviceMode: branch.serviceMode,
                  deliveryScanRequired: branch.deliveryScanRequired,
                  taxRateBp: branch.taxRateBp,
                  address: branch.address,
                  phone: branch.phone,
                  receiptHeader: branch.receiptHeader,
                  receiptFooter: branch.receiptFooter,
                  loyaltyPointsPerUnit: branch.loyaltyPointsPerUnit,
                  loyaltyMaxRedeemBp: branch.loyaltyMaxRedeemBp,
                  loyaltyPointValueMinor: branch.loyaltyPointValueMinor,
                  isActive: branch.isActive,
                }}
              />
              <TablesAdmin branchId={branch.id} tables={tablesByBranch.get(branch.id) ?? []} />
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function percent(bp: number): string {
  return (bp / 100).toFixed(2);
}
