'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { translate } from '@/lib/i18n/dictionary';
import type { Locale } from '@/lib/i18n/dictionary';
import { messageForCode } from '@/lib/ui/error-message';
import type { CampaignView } from '@/server/services/campaigns';

/**
 * Campaigns: write once, send to one person, a chosen set, or everybody.
 *
 * "Send all" loops here in the browser rather than on the server. That is not a
 * shortcut: the bridge is a container on his PC, there is no always-on process to
 * own a job, and a browser loop means a closed tab stops the sending instead of
 * leaving something running. Every recipient has its own row, so a campaign stopped
 * halfway picks up where it stopped when the screen comes back.
 */
export function CampaignsPanel({
  locale,
  campaigns,
  customers,
}: {
  locale: Locale;
  campaigns: CampaignView[];
  customers: { id: string; name: string; phoneDisplay: string | null }[];
}) {
  const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
    translate(locale, key, params);
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [body, setBody] = useState('');
  const [audience, setAudience] = useState<'ALL' | 'SELECTED'>('ALL');
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);

  async function post(url: string, payload: unknown): Promise<{ error: string | null; data?: unknown }> {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (response.ok) return { error: null, data: (await response.json().catch(() => null))?.data };
    const parsed = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
    return { error: messageForCode(parsed?.error?.code, t, 'error.unknown') };
  }

  async function sendBatch(
    campaignId: string,
    limit: number,
  ): Promise<{ attempted: number; remaining: number; sent: number; failed: number; skipped: number } | null> {
    const response = await post(`/api/admin/campaigns/${campaignId}/batch`, { limit });
    if (response.error) {
      setMessage(response.error);
      return null;
    }
    const result = (
      response.data as {
        result?: { attempted: number; remaining: number; sent: number; failed: number; skipped: number };
      }
    )?.result;
    return result ?? null;
  }

  /** One batch, then stop. */
  function sendNext(campaign: CampaignView): void {
    setSendingId(campaign.id);
    setMessage(null);
    startTransition(async () => {
      const result = await sendBatch(campaign.id, 10);
      setSendingId(null);
      if (result) {
        setProgress(
          t('campaigns.batchResult', {
            sent: result.sent,
            failed: result.failed,
            skipped: result.skipped,
            remaining: result.remaining,
          }),
        );
        router.refresh();
      }
    });
  }

  /** Batch after batch until nothing is pending, or the tab closes. */
  function sendAll(campaign: CampaignView): void {
    setSendingId(campaign.id);
    setMessage(null);
    startTransition(async () => {
      let remaining = campaign.counts.pending;
      let sent = 0;
      while (remaining > 0) {
        const result = await sendBatch(campaign.id, 10);
        if (!result) break;
        sent += result.sent;
        remaining = result.remaining;
        setProgress(t('campaigns.sending', { sent, remaining }));
        if (result.attempted === 0) break;
      }
      setSendingId(null);
      setProgress(t('campaigns.doneSending', { sent }));
      router.refresh();
    });
  }

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-neutral-200 bg-white p-4">
      <div>
        <h2 className="text-sm font-semibold">{t('campaigns.title')}</h2>
        <p className="text-xs text-neutral-500">{t('campaigns.subtitle')}</p>
      </div>

      {message ? <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{message}</p> : null}
      {progress ? <p className="rounded-lg bg-neutral-100 px-3 py-2 text-sm">{progress}</p> : null}

      <label className="flex flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('campaigns.body')}</span>
        <textarea
          value={body}
          onChange={(event) => setBody(event.target.value)}
          rows={3}
          className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
        />
      </label>

      <div className="flex flex-wrap items-center gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input type="radio" checked={audience === 'ALL'} onChange={() => setAudience('ALL')} />
          {t('campaigns.audienceAll', { count: customers.length })}
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" checked={audience === 'SELECTED'} onChange={() => setAudience('SELECTED')} />
          {t('campaigns.audienceSelected')}
        </label>
      </div>

      {audience === 'SELECTED' ? (
        <div className="flex max-h-40 flex-col gap-1 overflow-y-auto rounded-lg border border-neutral-200 p-2 text-sm">
          {customers.map((customer) => (
            <label key={customer.id} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={selected.includes(customer.id)}
                onChange={(event) =>
                  setSelected((current) =>
                    event.target.checked ? [...current, customer.id] : current.filter((id) => id !== customer.id),
                  )
                }
              />
              <span>{customer.name}</span>
              <span className="text-xs text-neutral-500" dir="ltr">
                {customer.phoneDisplay ?? '—'}
              </span>
            </label>
          ))}
        </div>
      ) : null}

      <button
        type="button"
        disabled={pending || body.trim().length < 2 || (audience === 'SELECTED' && selected.length === 0)}
        onClick={() =>
          startTransition(async () => {
            const result = await post('/api/admin/campaigns', {
              body,
              ...(audience === 'SELECTED' ? { customerIds: selected } : {}),
            });
            if (result.error) {
              setMessage(result.error);
              return;
            }
            setBody('');
            setSelected([]);
            setMessage(t('campaigns.queued'));
            router.refresh();
          })
        }
        className="self-start rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        {t('campaigns.queue')}
      </button>

      <div className="flex flex-col gap-2">
        {campaigns.length === 0 ? <p className="text-xs text-neutral-500">{t('campaigns.empty')}</p> : null}
        {campaigns.map((campaign) => (
          <div key={campaign.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-neutral-200 p-3">
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-sm">{campaign.body}</span>
              <span className="text-xs text-neutral-500">
                {t('campaigns.counts', {
                  sent: campaign.counts.sent,
                  failed: campaign.counts.failed,
                  skipped: campaign.counts.skipped,
                  pending: campaign.counts.pending,
                })}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={sendingId !== null || campaign.counts.pending === 0}
                onClick={() => sendNext(campaign)}
                className="rounded-md border border-neutral-300 px-2.5 py-1 text-xs font-medium disabled:opacity-50"
              >
                {t('campaigns.sendNext', { remaining: campaign.counts.pending })}
              </button>
              <button
                type="button"
                disabled={sendingId !== null || campaign.counts.pending === 0}
                onClick={() => sendAll(campaign)}
                className="rounded-md bg-neutral-900 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-50"
              >
                {t('campaigns.sendAll')}
              </button>
            </div>
          </div>
        ))}
      </div>

      <p className="text-[11px] text-neutral-500">{t('campaigns.stopsIfClosed')}</p>
    </section>
  );
}
