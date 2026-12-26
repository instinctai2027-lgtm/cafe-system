import { getDb } from '@/db';
import { getDisplayView } from '@/server/services/display';
import { resolveDisplayByToken } from '@/server/services/table-context';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { DisplayScreen } from '@/components/display-screen';
import { FullscreenToggle } from '@/components/fullscreen-toggle';

export const dynamic = 'force-dynamic';

/**
 * The screen that faces the customer.
 *
 * It mirrors the order the cashier is working on - the cashier publishes it, and
 * this page reads that pointer - and shows a welcome screen when there is none.
 * No admin controls, no internal notes, and no customer identity beyond the
 * order's own items and totals.
 */
export default async function DisplayPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const db = getDb();

  const screen = await resolveDisplayByToken(db, token).catch(() => null);
  if (!screen) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-neutral-950 p-8 text-center text-white">
        <p className="text-lg text-neutral-400">{t('pickup.unknownBranch')}</p>
      </main>
    );
  }

  const view = await getDisplayView(db, {
    tenantId: screen.tenantId,
    branchId: screen.branchId,
    userId: screen.userId,
  });

  return (
    <>
      <div className="fixed end-3 top-3 z-50 text-white/50" data-app-chrome>
        <FullscreenToggle className="text-white/60" />
      </div>
      <DisplayScreen
        branchId={screen.branchId}
        displayToken={token}
        branchName={screen.branchName}
        cashierName={screen.cashierName}
        initial={view}
      />
    </>
  );
}
