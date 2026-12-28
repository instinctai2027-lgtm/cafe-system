import { z } from 'zod';

import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { rotateScreenToken } from '@/server/services/screens-admin';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z
  .object({
    kind: z.enum(['display', 'table', 'kiosk']),
    id: z.string().uuid(),
  })
  .strict();

/** Replace one screen or table token. The old link stops working at once. */
export const POST = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const input = parseBody(schema, await readJson(request));
  const result = await rotateScreenToken(db, { actor, kind: input.kind, id: input.id });
  return jsonOk(result);
});
