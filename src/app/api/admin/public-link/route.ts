import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { readPublicLink, setPublicLink } from '@/server/services/public-link';
import { errors } from '@/server/errors';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z.object({ url: z.string().trim().max(300).nullable() }).strict();

export const GET = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  if (!actor.tenantId) throw errors.forbidden('Pick an organisation first.');
  return jsonOk(await readPublicLink(db, actor.tenantId));
});

export const POST = route(async (request: Request) => {
  const input = parseBody(schema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk(await setPublicLink(db, { actor, url: input.url }));
});
