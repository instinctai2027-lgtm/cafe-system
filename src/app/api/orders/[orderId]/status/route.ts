import { after } from 'next/server';

import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { transitionOrder } from '@/server/services/transition-order';
import { clientMeta, jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { transitionOrderSchema } from '@/server/validation/orders';
import { dispatchOutbox } from '@/server/services/webhook-dispatch';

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
  after(async () => {
    try {
      await dispatchOutbox(getDb());
    } catch {
      /* the outbox row stays PENDING; the next drain retries it */
    }
  });

  return jsonOk({ order: result.order });
});
