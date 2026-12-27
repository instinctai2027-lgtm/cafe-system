import { getDb } from '@/db';
import { getBranchMenu } from '@/server/services/menu';
import { resolveBranchByKioskToken } from '@/server/services/table-context';
import { PublicOrderScreen } from '@/app/order/[token]/public-order-screen';
import { toComposerCategories } from '@/lib/ui/composer-mapping';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';

export const dynamic = 'force-dynamic';

export default async function KioskPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const db = getDb();

  const locale = await getLocale();
  let branch;
  try {
    branch = await resolveBranchByKioskToken(db, token);
  } catch {
    return (
      <main className="mx-auto max-w-md px-6 py-16 text-center">
        <h1 className="text-lg font-semibold">{translate(locale, 'public.invalidKiosk')}</h1>
        <p className="mt-2 text-sm text-neutral-500">{translate(locale, 'public.askStaff')}</p>
      </main>
    );
  }

  const menu = await getBranchMenu(db, { tenantId: branch.tenantId, branchId: branch.id });

  return (
    <PublicOrderScreen
      mode="KIOSK"
      token={token}
      branchName={branch.name}
      currency={branch.currency}
      taxRateBp={branch.taxRateBp}
      serviceChargeBp={branch.serviceChargeBp}
      categories={toComposerCategories(menu.categories)}
    />
  );
}
