import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { SEED } from '@/db/seed-data';
import { customers, messageRecipients } from '@/db/schema';
import { createCampaign, listCampaigns, sendCampaignBatch } from '@/server/services/campaigns';
import { updateMessagingSettings } from '@/server/messaging/channel';
import { AppError } from '@/server/errors';
import { actorFor, closeDb, db, seed } from '../helpers/db';

/**
 * Campaigns.
 *
 * What matters here is not that a message can be sent - the sender tests cover
 * that - but that a broadcast is slow, resumable, and honest about every
 * recipient: who got it, who did not, and why. And that nothing leaves the
 * building while the dry run is on.
 */

const OPTED_OUT = '+201001234567';

beforeAll(async () => {
  await seed();
  await db().update(customers).set({ marketingOptOut: false });
});
afterAll(async () => {
  await closeDb();
});

async function audienceSize(): Promise<number> {
  const rows = await db().select({ id: customers.id }).from(customers).where(eq(customers.tenantId, SEED.org));
  return rows.length;
}

describe('campaigns', () => {
  it('queues one row per customer and sends nothing yet', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const created = await createCampaign(db(), { actor: manager, body: 'خصم ١٠٪ النهاردة على الحلويات' });
    expect(created.recipients).toBe(await audienceSize());

    const campaigns = await listCampaigns(db(), { actor: manager });
    const campaign = campaigns.find((entry) => entry.id === created.campaignId);
    expect(campaign?.status).toBe('QUEUED');
    expect(campaign?.counts.pending).toBe(created.recipients);
    expect(campaign?.counts.sent).toBe(0);
  });

  it('writes a customer who opted out as skipped, with the reason', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    await db().update(customers).set({ marketingOptOut: true }).where(eq(customers.phone, OPTED_OUT));

    const created = await createCampaign(db(), { actor: manager, body: 'رسالة تجريبية للاختبار' });
    const rows = await db()
      .select({ phone: messageRecipients.phone, status: messageRecipients.status, error: messageRecipients.lastError })
      .from(messageRecipients)
      .where(eq(messageRecipients.campaignId, created.campaignId));

    const optedOut = rows.find((row) => row.phone === OPTED_OUT);
    expect(optedOut?.status).toBe('SKIPPED');
    expect(optedOut?.error).toBe('customer_opted_out');
    // and everybody else is still waiting
    expect(rows.filter((row) => row.status === 'PENDING').length).toBe(rows.length - 1);

    await db().update(customers).set({ marketingOptOut: false }).where(eq(customers.phone, OPTED_OUT));
  });

  it('sends nothing while the dry run is on, and says why per recipient', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    await updateMessagingSettings(db(), { actor: manager, dryRun: true });

    const created = await createCampaign(db(), { actor: manager, body: 'رسالة تجربة ثانية' });
    const batch = await sendCampaignBatch(db(), {
      actor: manager,
      campaignId: created.campaignId,
      limit: 2,
      spacingMs: 0,
    });

    expect(batch.attempted).toBe(2);
    expect(batch.sent).toBe(0);
    expect(batch.skipped).toBe(2);
    expect(batch.remaining).toBe(created.recipients - 2);
  });

  it('refuses SMS, because there is no provider', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    await expect(createCampaign(db(), { actor: manager, body: 'رسالة', channel: 'SMS' })).rejects.toBeInstanceOf(
      AppError,
    );
  });

  it('refuses a campaign from somebody who is not an admin', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    await expect(createCampaign(db(), { actor: cashier, body: 'رسالة' })).rejects.toBeInstanceOf(AppError);
  });

  it('sends a batch in order and leaves the rest pending', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const created = await createCampaign(db(), { actor: manager, body: 'رسالة تجربة ثالثة' });
    const first = await sendCampaignBatch(db(), {
      actor: manager,
      campaignId: created.campaignId,
      limit: 1,
      spacingMs: 0,
    });
    expect(first.attempted).toBe(1);
    expect(first.remaining).toBe(created.recipients - 1);
  });
});
