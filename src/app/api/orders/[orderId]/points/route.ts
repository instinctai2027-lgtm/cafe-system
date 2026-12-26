import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { redeemOrderPoints } from '@/server/services/loyalty-redeem';
import { clientMeta, jsonOk, route } from '@/server/http/api';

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
  const result = await redeemOrderPoints(db, { actor, orderId, meta: clientMeta(request) });
  return jsonOk(result, { status: 201 });
});
