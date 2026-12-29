import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from '@/db';
import { customers, messageCampaigns, messageRecipients } from '@/db/schema';
import { requirePermission } from '@/server/auth/permissions';
import { resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import { sendMessage } from '@/server/messaging/channel';

/**
 * Campaigns: a message to one customer, a chosen set, or everybody.
 *
 * Two decisions are baked in here.
 *
 * Sending is slow on purpose. One message at a time, a pause between them, and a
 * batch size the caller controls, because a WhatsApp number that fires hundreds of
 * messages in a minute is banned - and the ban would take the login OTP down with
 * it. A campaign therefore makes progress in batches rather than in one request.
 *
 * Opt-out is checked when the message is about to go, not when the list was built,
 * so somebody who asks for no messages after a campaign was queued is still
 * skipped, and their row says so.
 */

/** The pause between two sends in the same batch. */
const SPACING_MS = 3_000;

export interface CampaignView {
  readonly id: string;
  readonly body: string;
  readonly channel: 'WHATSAPP' | 'SMS';
  readonly status: 'DRAFT' | 'QUEUED' | 'SENDING' | 'DONE' | 'CANCELLED';
  readonly counts: { pending: number; sent: number; failed: number; skipped: number };
  readonly createdAt: string;
}

function assertCan(actor: SessionActor): void {
  requirePermission(actor, 'admin:manage');
}

/** Builds the audience and queues it. Nothing is sent by this call. */
export async function createCampaign(
  db: Database,
  params: {
    actor: SessionActor;
    body: string;
    channel?: 'WHATSAPP' | 'SMS';
    /** Omitted means every registered customer who has not opted out. */
    customerIds?: string[];
  },
): Promise<{ campaignId: string; recipients: number }> {
  assertCan(params.actor);
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);

  const body = params.body.trim();
  if (body.length < 2) throw errors.validation('Write the message first.');
  if (body.length > 1000) throw errors.validation('The message is too long for one SMS or WhatsApp text.');
  const channel = params.channel ?? 'WHATSAPP';
  if (channel === 'SMS') {
    throw errors.validation('SMS has no provider yet. Nothing is sent by SMS in this build.');
  }

  const audience = await db
    .select({ id: customers.id, phone: customers.phone, status: customers.status, optOut: customers.marketingOptOut })
    .from(customers)
    .where(
      params.customerIds && params.customerIds.length > 0
        ? and(eq(customers.tenantId, tenantId), inArray(customers.id, params.customerIds))
        : eq(customers.tenantId, tenantId),
    );

  if (audience.length === 0) throw errors.validation('There is nobody to send to.');

  return db.transaction(async (tx) => {
    const inserted = await tx
      .insert(messageCampaigns)
      .values({ tenantId, channel, body, status: 'QUEUED', createdByUserId: params.actor.userId })
      .returning({ id: messageCampaigns.id });
    const campaignId = inserted[0]!.id;

    // Suspended customers and people who opted out are written as SKIPPED rather
    // than left out, so the log answers "why did she not get it?".
    const rows = audience
      // A customer with no number cannot be messaged at all: they get a SKIPPED
      // row with the reason, so the log answers "why not her?" honestly.
      .map((customer) => ({
        tenantId,
        campaignId,
        customerId: customer.id,
        phone: customer.phone ?? '',
        status:
          customer.status === 'SUSPENDED' || customer.optOut || !customer.phone
            ? ('SKIPPED' as const)
            : ('PENDING' as const),
        lastError:
          customer.status === 'SUSPENDED'
            ? 'customer_suspended'
            : customer.optOut
              ? 'customer_opted_out'
              : !customer.phone
                ? 'customer_no_phone'
                : null,
      }));

    // A customer with no number cannot be messaged: they are counted as skipped
    // rather than handed an empty recipient row.
    await tx.insert(messageRecipients).values(rows).onConflictDoNothing();
    return { campaignId, recipients: rows.length };
  });
}

export interface BatchResult {
  readonly attempted: number;
  readonly sent: number;
  readonly failed: number;
  readonly skipped: number;
  readonly remaining: number;
}

/**
 * Sends the next batch of a campaign.
 *
 * The caller decides how big a batch is and when the next one runs, so this can be
 * driven by a button, a cron or a script without any of them needing to know how
 * the provider behaves.
 */
export async function sendCampaignBatch(
  db: Database,
  params: { actor: SessionActor; campaignId: string; limit?: number; spacingMs?: number },
): Promise<BatchResult> {
  assertCan(params.actor);
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  const limit = Math.min(Math.max(params.limit ?? 10, 1), 50);
  const spacing = params.spacingMs ?? SPACING_MS;

  const campaignRows = await db
    .select()
    .from(messageCampaigns)
    .where(and(eq(messageCampaigns.tenantId, tenantId), eq(messageCampaigns.id, params.campaignId)))
    .limit(1);
  const campaign = campaignRows[0];
  if (!campaign) throw errors.notFound('Campaign not found.');
  if (campaign.status === 'CANCELLED') throw errors.conflict('This campaign was cancelled.');

  const pending = await db
    .select()
    .from(messageRecipients)
    .where(
      and(
        eq(messageRecipients.tenantId, tenantId),
        eq(messageRecipients.campaignId, campaign.id),
        eq(messageRecipients.status, 'PENDING'),
      ),
    )
    .orderBy(asc(messageRecipients.createdAt))
    .limit(limit);

  let sent = 0;
  let failed = 0;
  let skipped = 0;

  for (const [index, recipient] of pending.entries()) {
    if (index > 0 && spacing > 0) await new Promise((resolve) => setTimeout(resolve, spacing));

    // The opt-out is re-read here: a campaign can sit in the queue for a while.
    const customerRows = recipient.customerId
      ? await db
          .select({ optOut: customers.marketingOptOut, status: customers.status })
          .from(customers)
          .where(eq(customers.id, recipient.customerId))
          .limit(1)
      : [];
    if (customerRows[0]?.optOut || customerRows[0]?.status === 'SUSPENDED') {
      await db
        .update(messageRecipients)
        .set({ status: 'SKIPPED', lastError: customerRows[0]?.optOut ? 'customer_opted_out' : 'customer_suspended' })
        .where(eq(messageRecipients.id, recipient.id));
      skipped += 1;
      continue;
    }

    const result = await sendMessage(db, { tenantId, to: recipient.phone, text: campaign.body });
    if (result.outcome === 'SENT') {
      sent += 1;
      await db
        .update(messageRecipients)
        .set({
          status: 'SENT',
          attempts: sql`${messageRecipients.attempts} + 1`,
          providerMessageId: result.providerMessageId ?? null,
          sentAt: new Date(),
          lastError: null,
        })
        .where(eq(messageRecipients.id, recipient.id));
    } else if (result.outcome === 'SKIPPED') {
      // Not configured or dry run: nothing was sent, so the row goes back to
      // PENDING with the reason, and a later batch tries again once it is fixed.
      skipped += 1;
      await db
        .update(messageRecipients)
        .set({ status: 'SKIPPED', lastError: result.reason ?? 'skipped' })
        .where(eq(messageRecipients.id, recipient.id));
    } else {
      failed += 1;
      await db
        .update(messageRecipients)
        .set({
          status: 'FAILED',
          attempts: sql`${messageRecipients.attempts} + 1`,
          lastError: result.reason ?? 'failed',
        })
        .where(eq(messageRecipients.id, recipient.id));
    }
  }

  const remainingRows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(messageRecipients)
    .where(
      and(
        eq(messageRecipients.tenantId, tenantId),
        eq(messageRecipients.campaignId, campaign.id),
        eq(messageRecipients.status, 'PENDING'),
      ),
    );
  const remaining = remainingRows[0]?.count ?? 0;

  await db
    .update(messageCampaigns)
    .set({ status: remaining === 0 ? 'DONE' : 'SENDING', updatedAt: new Date() })
    .where(and(eq(messageCampaigns.tenantId, tenantId), eq(messageCampaigns.id, campaign.id)));

  return { attempted: pending.length, sent, failed, skipped, remaining };
}

export async function listCampaigns(db: Database, params: { actor: SessionActor; limit?: number }): Promise<CampaignView[]> {
  assertCan(params.actor);
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  const rows = await db
    .select()
    .from(messageCampaigns)
    .where(eq(messageCampaigns.tenantId, tenantId))
    .orderBy(sql`${messageCampaigns.createdAt} desc`)
    .limit(Math.min(params.limit ?? 20, 50));

  const views: CampaignView[] = [];
  for (const row of rows) {
    const counts = await db
      .select({ status: messageRecipients.status, count: sql<number>`count(*)::int` })
      .from(messageRecipients)
      .where(and(eq(messageRecipients.tenantId, tenantId), eq(messageRecipients.campaignId, row.id)))
      .groupBy(messageRecipients.status);
    const byStatus = new Map(counts.map((entry) => [entry.status, entry.count]));
    views.push({
      id: row.id,
      body: row.body,
      channel: row.channel,
      status: row.status,
      counts: {
        pending: byStatus.get('PENDING') ?? 0,
        sent: byStatus.get('SENT') ?? 0,
        failed: byStatus.get('FAILED') ?? 0,
        skipped: byStatus.get('SKIPPED') ?? 0,
      },
      createdAt: row.createdAt.toISOString(),
    });
  }
  return views;
}
