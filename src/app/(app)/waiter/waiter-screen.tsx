'use client';

import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { OrderComposer, type ComposerCategory, type ComposerTable, type SubmitPayload } from '@/components/order-composer';
import { useOutbox } from '@/components/use-outbox';
import { ReadyOrdersAlert } from '@/components/ready-orders-alert';
import { useI18n } from '@/lib/i18n/client';

interface WaiterScreenProps {
  branches: { id: string; name: string }[];
  branchId: string;
  currency: string;
  /** The branch's rates, so the composer shows the total the till will ask for. */
  taxRateBp: number;
  serviceChargeBp: number;
  categories: ComposerCategory[];
  tables: ComposerTable[];
  /**
   * When the screen was opened from a table card, that table is fixed: the
   * composer hides its picker and the order goes to this table only.
   */
  fixedTable?: ComposerTable | null;
}

export function WaiterScreen({
  branches,
  branchId,
  currency,
  taxRateBp,
  serviceChargeBp,
  categories,
  tables,
  fixedTable = null,
}: WaiterScreenProps) {
  const router = useRouter();
  const outbox = useOutbox();
  const { t } = useI18n();

  async function submit(payload: SubmitPayload) {
    const result = await outbox.submit('/api/orders', {
      ...payload,
      branchId,
      source: 'WAITER',
      status: 'SUBMITTED',
    });

    if (result.status === 'sent') {
      router.refresh();
      if (fixedTable) router.push(`/waiter?branch=${branchId}`);
      return { status: 'sent' as const, message: t('waiter.sent') };
    }
    if (result.status === 'queued') {
      return {
        status: 'queued' as const,
        message: t('waiter.queuedMessage', { count: outbox.pending }),
      };
    }
    if (result.status === 'review' || result.status === 'failed') {
      // The server refused this order. It is held on the tablet, never sent, and
      // the composer shows why; the badge below stops saying "all sent".
      const failure = new Error(result.message) as Error & { code?: string };
      failure.code = result.code;
      throw failure;
    }
    throw new Error(t('waiter.sendFailed'));
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('waiter.title')}</h1>
          <p className="text-sm text-neutral-500">
            {fixedTable ? t('waiter.tableSubtitle') : t('waiter.subtitle')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* An order that is ready is work for the floor: it is announced. */}
          <ReadyOrdersAlert branchId={branchId} />
          {outbox.pending > 0 ? (
            <button
              type="button"
              onClick={() => void outbox.flush()}
              className="rounded-full bg-amber-100 px-3 py-1.5 text-xs font-medium text-amber-900"
            >
              {t('waiter.queued', { count: outbox.pending })}
            </button>
          ) : outbox.unsent > 0 ? (
            <button
              type="button"
              onClick={() => void outbox.discardUnsent()}
              title={t('waiter.reviewHint')}
              className="rounded-full bg-red-100 px-3 py-1.5 text-xs font-medium text-red-800"
            >
              {t('waiter.needsReview', { count: outbox.unsent })}
            </button>
          ) : (
            <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700">
              {t('waiter.allSent')}
            </span>
          )}
          {branches.length > 1 ? (
            <div className="flex gap-1">
              {branches.map((branch) => (
                <Link
                  key={branch.id}
                  href={`/waiter?branch=${branch.id}`}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium ${
                    branch.id === branchId ? 'bg-neutral-900 text-white' : 'bg-white ring-1 ring-neutral-200'
                  }`}
                >
                  {branch.name}
                </Link>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {outbox.lastError ? (
        <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {outbox.lastError}
          <button type="button" className="ms-2 underline" onClick={outbox.clearError}>
            {t('common.dismiss')}
          </button>
        </div>
      ) : null}

      {fixedTable ? (
        <div className="flex items-center justify-between rounded-xl border border-neutral-200 bg-white px-4 py-3">
          <div>
            <p className="text-xs text-neutral-500">{t('waiter.table')}</p>
            <p className="text-lg font-semibold">
              <bdi>{fixedTable.tableNumber}</bdi>
            </p>
          </div>
          <Link href={`/waiter?branch=${branchId}`} className="text-sm underline">
            {t('waiter.backToFloor')}
          </Link>
        </div>
      ) : null}

      {/* A waiter serves tables: the order is always dine in, with no service-type
          choice on this screen. The till keeps its own takeaway option. */}
      <OrderComposer
        repeatBranchId={branchId}
        categories={categories}
        currency={currency}
        taxRateBp={taxRateBp}
        serviceChargeBp={serviceChargeBp}
        showImages={false}
        tables={fixedTable ? [fixedTable] : tables}
        showTablePicker={!fixedTable}
        serviceTypes={['DINE_IN']}
        submitLabel={t('composer.send')}
        onSubmit={submit}
      />
    </div>
  );
}
