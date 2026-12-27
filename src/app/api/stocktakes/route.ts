import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { startStocktake } from '@/server/services/stocktake';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z
  .object({ branchId: z.string().uuid(), note: z.string().trim().max(200).optional() })
  .strict();

export const POST = route(async (request: Request) => {
  const input = parseBody(schema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk(await startStocktake(db, { actor, ...input }), { status: 201 });
});
