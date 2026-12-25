import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { getOrderForActor } from '@/server/services/orders-read';
import { jsonOk, route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async (request: Request, context: { params: Promise<{ orderId: string }> }) => {
  const { orderId } = await context.params;
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const order = await getOrderForActor(db, { actor, orderId });
  return jsonOk({ order });
});
