import { getDb } from '@/db';
import { listPickupOrders } from '@/server/services/public-site';
import { resolveBranchByKioskToken } from '@/server/services/table-context';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { FullscreenToggle } from '@/components/fullscreen-toggle';
import { LiveRefresh } from '@/components/live-refresh';

export const dynamic = 'force-dynamic';

/**
 * The screen on the wall: orders that are ready to be collected.
 *
 * It shows the order numbers only, never a name, a phone number or a total, and
 * it refreshes itself so nobody has to touch the device. The branch is
 * identified by its own token, so one cafe's screen cannot show another's
 * orders.
 */
export default async function PickupDisplayPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const db = getDb();

  const branch = await resolveBranchByKioskToken(db, token).catch(() => null);
  if (!branch) {
    return (
      <main className="flex min-h-dvh items-center justify-center p-8 text-center">
        <p className="text-lg text-neutral-500">{t('pickup.unknownBranch')}</p>
      </main>
    );
  }

  const ready = await listPickupOrders(db, branch.id);

  return (
    <main className="relative flex min-h-dvh flex-col gap-8 bg-neutral-950 p-10 text-white">
      <LiveRefresh branchId={branch.id} kioskToken={token} fallbackMs={15_000} />
      <div className="absolute end-4 top-4 text-neutral-600">
        <FullscreenToggle />
      </div>
      <header className="flex flex-col items-center gap-1">
        <h1 className="text-5xl font-semibold tracking-tight">جاهز للاستلام</h1>
        <p className="text-2xl text-neutral-400" dir="ltr">
          Ready for Pickup
        </p>
        <p className="text-sm text-neutral-500">{branch.name}</p>
      </header>

      {ready.length === 0 ? (
        <div className="flex flex-1 items-center justify-center">
          <p className="text-2xl text-neutral-500">{t('pickup.empty')}</p>
        </div>
      ) : (
        <ul className="flex flex-1 flex-wrap content-center items-center justify-center gap-6">
          {ready.map((order) => (
            <li
              key={order.orderNumber}
              className="flex h-40 w-64 items-center justify-center rounded-3xl bg-white text-neutral-900"
            >
              <span className="text-6xl font-bold tracking-wider">{order.orderNumber}</span>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
