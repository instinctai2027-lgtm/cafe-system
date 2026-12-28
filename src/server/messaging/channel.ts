import { isSealed, openSecret, sealSecret } from './secrets';
import { eq } from 'drizzle-orm';
import type { Database } from '@/db';
import { messagingSettings } from '@/db/schema';
import { requirePermission } from '@/server/auth/permissions';
import { resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import { sendViaEvolution } from './evolution';

/**
 * One way in and out for every message this system sends.
 *
 * A channel is a function, not a library: `send` takes a number and a text and
 * answers with a result object, never with an exception. That shape is what lets
 * the WhatsApp bridge be swapped for a paid provider later without touching a
 * single caller, and what lets a caller decide to carry on when the bridge is
 * down - which it will be, because it runs on his own PC.
 *
 * Two rules are enforced here rather than left to callers:
 *
 * 1. Nothing is sent while `dryRun` is on, and it is on until somebody turns it
 *    off on the admin screen. A test or a half-built feature cannot message a
 *    real customer by accident.
 * 2. A send never waits longer than the channel's timeout, because a dead tunnel
 *    hangs instead of refusing, and a cashier must not watch a spinner because
 *    his PC is asleep.
 */

export type SendOutcome = 'SENT' | 'FAILED' | 'SKIPPED';

export interface SendResult {
  readonly outcome: SendOutcome;
  /** Why it was skipped or failed, in words an admin can act on. */
  readonly reason?: string;
  /** The provider's own id for the message, when it gave one. */
  readonly providerMessageId?: string;
  readonly durationMs?: number;
}

export interface WhatsAppConfig {
  readonly baseUrl: string;
  readonly instance: string;
  readonly apiKey: string;
}

/** Short on purpose: a hanging ngrok tunnel must not become a hanging screen. */
export const MESSAGE_TIMEOUT_MS = 8_000;

export async function loadMessagingSettings(db: Database, tenantId: string) {
  const rows = await db.select().from(messagingSettings).where(eq(messagingSettings.tenantId, tenantId)).limit(1);
  return rows[0] ?? null;
}

/** What the admin screen may see: everything except the key. */
export interface MessagingSettingsView {
  readonly whatsappEnabled: boolean;
  readonly smsEnabled: boolean;
  readonly evolutionBaseUrl: string | null;
  readonly evolutionInstance: string | null;
  /** True when a key is stored; the key itself never leaves the server. */
  readonly evolutionApiKeySet: boolean;
  /**
   * True when that key is encrypted at rest. False means MESSAGING_KEY_SECRET is
   * not set on this machine and the key is sitting in the database as typed.
   */
  readonly evolutionApiKeyProtected: boolean;
  readonly dryRun: boolean;
  readonly testRecipients: readonly string[];
}

export function toSettingsView(row: typeof messagingSettings.$inferSelect | null): MessagingSettingsView {
  return {
    whatsappEnabled: row?.whatsappEnabled ?? false,
    smsEnabled: row?.smsEnabled ?? false,
    evolutionBaseUrl: row?.evolutionBaseUrl ?? null,
    evolutionInstance: row?.evolutionInstance ?? null,
    evolutionApiKeySet: Boolean(row?.evolutionApiKey),
    evolutionApiKeyProtected: isSealed(row?.evolutionApiKey),
    dryRun: row?.dryRun ?? true,
    testRecipients: row?.testRecipients ?? [],
  };
}

/**
 * Sends one message to one number through whichever channel is configured.
 *
 * Callers must treat a non-SENT result as normal: the account, the order or the
 * password still exists, the message just did not go out, and the screen says so.
 */
export async function sendMessage(
  db: Database,
  params: {
    tenantId: string;
    to: string;
    text: string;
    /** Set by the admin screen's test button: a dry run never blocks a test. */
    allowInDryRun?: boolean;
  },
): Promise<SendResult> {
  const settings = await loadMessagingSettings(db, params.tenantId);
  if (!settings || !settings.whatsappEnabled) {
    return { outcome: 'SKIPPED', reason: 'whatsapp_not_configured' };
  }
  if (!settings.evolutionBaseUrl || !settings.evolutionInstance || !settings.evolutionApiKey) {
    return { outcome: 'SKIPPED', reason: 'whatsapp_incomplete' };
  }
  // A key that cannot be opened means the secret changed since it was saved; say
  // so instead of sending with a token that cannot work.
  const apiKey = openSecret(settings.evolutionApiKey);
  if (!apiKey) {
    return { outcome: 'SKIPPED', reason: 'whatsapp_key_unreadable' };
  }
  if (settings.dryRun && !params.allowInDryRun) {
    return { outcome: 'SKIPPED', reason: 'dry_run' };
  }

  return sendViaEvolution({
    config: {
      baseUrl: settings.evolutionBaseUrl,
      instance: settings.evolutionInstance,
      apiKey,
    },
    to: params.to,
    text: params.text,
  });
}

/** Update the settings. The key is only written when a new one is supplied. */
export async function updateMessagingSettings(
  db: Database,
  params: {
    actor: SessionActor;
    whatsappEnabled?: boolean;
    smsEnabled?: boolean;
    evolutionBaseUrl?: string | null;
    evolutionInstance?: string | null;
    evolutionApiKey?: string | null;
    dryRun?: boolean;
    testRecipients?: string[];
  },
): Promise<MessagingSettingsView> {
  requirePermission(params.actor, 'admin:manage');
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);

  if (params.smsEnabled === true) {
    // There is no SMS provider in this build, and pretending otherwise would let
    // somebody believe messages are going out.
    throw errors.validation('SMS has no provider yet. Nothing is sent by SMS in this build.');
  }

  const patch: Partial<typeof messagingSettings.$inferInsert> = {
    updatedAt: new Date(),
    updatedByUserId: params.actor.userId,
  };
  if (params.whatsappEnabled !== undefined) patch.whatsappEnabled = params.whatsappEnabled;
  if (params.evolutionBaseUrl !== undefined) {
    patch.evolutionBaseUrl = params.evolutionBaseUrl ? params.evolutionBaseUrl.replace(/\/+$/, '') : null;
  }
  if (params.evolutionInstance !== undefined) patch.evolutionInstance = params.evolutionInstance || null;
  if (params.evolutionApiKey !== undefined) {
    // Encrypted with MESSAGING_KEY_SECRET when it is set; stored as typed when it
    // is not, and the screen says which of the two happened.
    patch.evolutionApiKey = params.evolutionApiKey ? sealSecret(params.evolutionApiKey) : null;
  }
  if (params.dryRun !== undefined) patch.dryRun = params.dryRun;
  if (params.testRecipients !== undefined) patch.testRecipients = params.testRecipients;

  const rows = await db
    .insert(messagingSettings)
    .values({ tenantId, ...patch })
    .onConflictDoUpdate({ target: messagingSettings.tenantId, set: patch })
    .returning();
  return toSettingsView(rows[0] ?? null);
}
