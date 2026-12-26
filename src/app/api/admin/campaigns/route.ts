import { z } from 'zod';
import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { createCampaign, listCampaigns } from '@/server/services/campaigns';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const createSchema = z
  .object({
    body: z.string().trim().min(2).max(1000),
    customerIds: z.array(z.string().uuid()).max(500).optional(),
  })
  .strict();

export const GET = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk({ campaigns: await listCampaigns(db, { actor }) });
});

export const POST = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const input = parseBody(createSchema, await readJson(request));
  const created = await createCampaign(db, { actor, body: input.body, customerIds: input.customerIds });
  return jsonOk(created);
});
