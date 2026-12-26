import { z } from 'zod';
import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import {
  loadMessagingSettings,
  sendMessage,
  toSettingsView,
  updateMessagingSettings,
} from '@/server/messaging/channel';
import { resolveTenantScope } from '@/server/auth/actor';
import { normalizeEgyptianPhone } from '@/server/services/customers';
import { errors } from '@/server/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const patchSchema = z
  .object({
    whatsappEnabled: z.boolean().optional(),
    smsEnabled: z.boolean().optional(),
    evolutionBaseUrl: z.string().trim().max(300).nullable().optional(),
    evolutionInstance: z.string().trim().max(120).nullable().optional(),
    /** Only ever written; the GET never returns it. */
    evolutionApiKey: z.string().trim().max(300).nullable().optional(),
    dryRun: z.boolean().optional(),
    testRecipients: z.array(z.string().trim().max(32)).max(10).optional(),
  })
  .strict();

const testSchema = z.object({ to: z.string().trim().min(6).max(32) }).strict();

export const GET = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const tenantId = resolveTenantScope(actor, actor.tenantId);
  const row = await loadMessagingSettings(db, tenantId);
  return jsonOk({ settings: toSettingsView(row) });
});

export const PATCH = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const input = parseBody(patchSchema, await readJson(request));
  const settings = await updateMessagingSettings(db, { actor, ...input });
  return jsonOk({ settings });
});

/**
 * Sends one real message to one number, ignoring the dry-run switch.
 *
 * This exists so an admin can prove the bridge works without waiting for a real
 * customer to need a password. It still refuses to reach a number that is not on
 * the test list, so a mistyped digit cannot message a stranger.
 */
export const POST = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const tenantId = resolveTenantScope(actor, actor.tenantId);
  const input = parseBody(testSchema, await readJson(request));

  const phone = normalizeEgyptianPhone(input.to);
  if (!phone) throw errors.customerPhoneInvalid();
  const row = await loadMessagingSettings(db, tenantId);
  const allowed = new Set((row?.testRecipients ?? []).map((entry) => normalizeEgyptianPhone(entry) ?? entry));
  if (!allowed.has(phone)) {
    throw errors.validation('That number is not on the test list. Add it in the settings first.', [
      { field: 'to', message: 'Not a test recipient' },
    ]);
  }

  const result = await sendMessage(db, {
    tenantId,
    to: phone,
    text: 'Cafe System: test message. لو وصلتك الرسالة دي، الواتساب شغال.',
    allowInDryRun: true,
  });
  return jsonOk({ result });
});
