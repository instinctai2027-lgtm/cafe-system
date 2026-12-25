import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { transitionOrder } from '@/server/services/transition-order';
import { clientMeta, jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { transitionOrderSchema } from '@/server/validation/orders';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = route(async (request: Request, context: { params: Promise<{ orderId: string }> }) => {
  const { orderId } = await context.params;
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const input = parseBody(transitionOrderSchema, await readJson(request));
  const result = await transitionOrder(db, {
    actor,
    orderId,
    input,
    meta: clientMeta(request),
  });
  return jsonOk({ order: result.order });
});
