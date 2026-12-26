import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { redeemOrderPoints } from '@/server/services/loyalty-redeem';
import { clientMeta, jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

const schema = z.object({ points: z.number().int().min(1).max(1_000_000).optional() }).strict();

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Spends the customer's points on this order.
 *
 * The body is empty on purpose: the server decides how many points to use, so a
 * till cannot ask for more than the branch rules and the balance allow.
 */
export const POST = route(async (request: Request, context: { params: Promise<{ orderId: string }> }) => {
  const { orderId } = await context.params;
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const body = await readJson(request).catch(() => ({}));
  const input = parseBody(schema, body ?? {});
  const result = await redeemOrderPoints(db, { actor, orderId, points: input.points, meta: clientMeta(request) });
  return jsonOk(result, { status: 201 });
});
