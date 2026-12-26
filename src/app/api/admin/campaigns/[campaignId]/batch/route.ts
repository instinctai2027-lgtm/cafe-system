import { z } from 'zod';
import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { sendCampaignBatch } from '@/server/services/campaigns';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({ limit: z.number().int().min(1).max(50).optional() }).strict();

/**
 * Sends the next batch of one campaign.
 *
 * The screen calls this in a loop for "send all", which is deliberate: the browser
 * is the thing that waits between batches, so a closed tab stops the sending
 * instead of leaving a server process running against a bridge that lives on his
 * PC. Every recipient has its own row, so a campaign stopped halfway resumes from
 * where it stopped.
 */
export const POST = route(async (request: Request, context: { params: Promise<{ campaignId: string }> }) => {
  const { campaignId } = await context.params;
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const input = parseBody(schema, await readJson(request).catch(() => ({})));
  const result = await sendCampaignBatch(db, { actor, campaignId, limit: input.limit });
  return jsonOk({ result });
});
