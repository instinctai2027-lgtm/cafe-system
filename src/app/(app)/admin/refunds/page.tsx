import { can } from '@/server/auth/actor';
import { getDb } from '@/db';
import { requirePagePermission } from '@/server/auth/page';
import { listBranchesForActor } from '@/server/services/branches';
import { listRefundablePayments } from '@/server/services/payments';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { RefundScreen, type RefundablePayment } from './refund-screen';

export const dynamic = 'force-dynamic';

/**
 * Refunds, for the people allowed to give money back.
 *
 * The page is one branch at a time, like the till, and every row is a payment the
 * server says still has something to refund.
 */
export default async function RefundsPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string }>;
}) {
  const actor = await requirePagePermission('order:refund');
  const db = getDb();
  const branches = await listBranchesForActor(db, actor);
  const params = await searchParams;
  const branch = branches.find((entry) => entry.id === params.branch) ?? branches[0];
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);

  if (!branch) {
    return <p className="text-sm text-neutral-500">{t('common.noBranch')}</p>;
  }

  const payments = can(actor, 'order:refund', branch.id)
    ? await listRefundablePayments(db, { actor, branchId: branch.id })
    : [];

  const rows: RefundablePayment[] = payments.map((payment) => ({
    id: payment.id,
    orderNumber: payment.orderNumber,
    method: payment.method,
    amountMinor: payment.amountMinor,
    refundedMinor: payment.refundedMinor,
    createdAt: payment.createdAt,
  }));

  return (
    <main className="flex flex-col gap-4 p-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">{t('refunds.title')}</h1>
          <p className="text-sm text-neutral-500">{t('refunds.subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {branches.map((entry) => (
            <a
              key={entry.id}
              href={`/admin/refunds?branch=${entry.id}`}
              className={`rounded-lg border px-3 py-1.5 text-sm ${
                entry.id === branch.id ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300'
              }`}
            >
              {entry.name}
            </a>
          ))}
        </div>
      </header>

      <RefundScreen payments={rows} currency={branch.currency} />
    </main>
  );
}
