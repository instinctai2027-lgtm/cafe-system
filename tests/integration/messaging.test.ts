import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { SEED } from '@/db/seed-data';
import { messagingSettings } from '@/db/schema';
import { sendMessage, toSettingsView, updateMessagingSettings } from '@/server/messaging/channel';
import { AppError } from '@/server/errors';
import { actorFor, closeDb, db, seed } from '../helpers/db';

/**
 * The message sender.
 *
 * Two properties matter more than anything it can do: it never sends while the
 * dry run is on (which is the default), and a missing or dead bridge is a result,
 * not an exception - the account or order that triggered the message must still
 * succeed.
 */

beforeAll(async () => {
  await seed();
});
afterAll(async () => {
  await closeDb();
});

describe('messaging settings', () => {
  it('starts off, with the dry run on and no key stored', async () => {
    const owner = await actorFor('manager.maadi@demo.local');
    const settings = await updateMessagingSettings(db(), { actor: owner, evolutionBaseUrl: 'https://x.ngrok-free.app' });
    expect(settings.whatsappEnabled).toBe(false);
    expect(settings.dryRun).toBe(true);
    expect(settings.evolutionApiKeySet).toBe(false);
    expect(settings.evolutionBaseUrl).toBe('https://x.ngrok-free.app');
  });

  it('never gives the key back to a browser', async () => {
    const owner = await actorFor('manager.maadi@demo.local');
    await updateMessagingSettings(db(), {
      actor: owner,
      evolutionApiKey: 'super-secret-key',
      evolutionInstance: 'cafe',
      whatsappEnabled: true,
    });
    const row = await db()
      .select()
      .from(messagingSettings)
      .where(eq(messagingSettings.tenantId, SEED.org))
      .limit(1);
    expect(row[0]?.evolutionApiKey).toBe('super-secret-key');

    const view = toSettingsView(row[0]!);
    expect(JSON.stringify(view)).not.toContain('super-secret-key');
    expect(view.evolutionApiKeySet).toBe(true);
  });

  it('refuses to switch on SMS, because there is no provider', async () => {
    const owner = await actorFor('manager.maadi@demo.local');
    await expect(updateMessagingSettings(db(), { actor: owner, smsEnabled: true })).rejects.toBeInstanceOf(AppError);
  });

  it('refuses a settings change from someone who is not an admin', async () => {
    const waiter = await actorFor('waiter.maadi@demo.local');
    await expect(updateMessagingSettings(db(), { actor: waiter, dryRun: false })).rejects.toBeInstanceOf(AppError);
  });
});

describe('sending', () => {
  it('skips, and says why, when nothing is configured', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    // a second organisation with no settings at all
    const otherTenant = '00000000-0000-4000-8000-0000000000ee';
    const result = await sendMessage(db(), { tenantId: otherTenant, to: '+201012345678', text: 'hello' });
    expect(result.outcome).toBe('SKIPPED');
    expect(result.reason).toBe('whatsapp_not_configured');
    expect(cashier.email).toBeTruthy();
  });

  it('skips while the dry run is on, even when the bridge is configured', async () => {
    const result = await sendMessage(db(), { tenantId: SEED.org, to: '+201012345678', text: 'hello' });
    expect(result.outcome).toBe('SKIPPED');
    expect(result.reason).toBe('dry_run');
  });

  it('fails as a result, not an exception, when the bridge is unreachable', async () => {
    const owner = await actorFor('manager.maadi@demo.local');
    await updateMessagingSettings(db(), {
      actor: owner,
      dryRun: false,
      whatsappEnabled: true,
      evolutionBaseUrl: 'http://127.0.0.1:9',
      evolutionInstance: 'cafe',
      evolutionApiKey: 'k',
    });

    const result = await sendMessage(db(), { tenantId: SEED.org, to: '+201012345678', text: 'hello' });
    expect(result.outcome).toBe('FAILED');
    expect(result.reason).toBeTruthy();
    // and nothing threw, which is the point: the caller carries on.
  }, 20_000);

  it('puts the dry run back on for the rest of the suite', async () => {
    const owner = await actorFor('manager.maadi@demo.local');
    const settings = await updateMessagingSettings(db(), { actor: owner, dryRun: true });
    expect(settings.dryRun).toBe(true);
  });
});
