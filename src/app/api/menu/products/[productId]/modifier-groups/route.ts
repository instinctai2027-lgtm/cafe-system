import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { setProductGroups } from '@/server/services/modifier-admin';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const putSchema = z.object({ groupIds: z.array(z.string().uuid()).max(50) }).strict();

/**
 * Which choice groups an item offers.
 *
 * The whole list is sent every time: the screen is the truth, and a group that is
 * not in it is not on the item any more.
 */
export const PUT = route(async (request: Request, context: { params: Promise<{ productId: string }> }) => {
  const { productId } = await context.params;
  const input = parseBody(putSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk(await setProductGroups(db, { actor, productId, groupIds: input.groupIds }));
});
