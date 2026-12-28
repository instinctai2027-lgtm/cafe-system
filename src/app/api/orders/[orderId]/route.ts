import { after } from 'next/server';

import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { editOrder } from '@/server/services/edit-order';
import { getOrderForActor } from '@/server/services/orders-read';
import { jsonOk, parseBody, route } from '@/server/http/api';
import { editOrderSchema } from '@/server/validation/orders';
import { dispatchOutbox } from '@/server/services/webhook-dispatch';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async (request: Request, context: { params: Promise<{ orderId: string }> }) => {
  const { orderId } = await context.params;
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const order = await getOrderForActor(db, { actor, orderId });
  return jsonOk({ order });
});

/**
 * Edit an order that is already at the till.
 *
 * PATCH rather than PUT: the request carries the new list of items and nothing
 * else about the order, and everything the request does not mention keeps the
 * value it already had.
 */
export const PATCH = route(async (request: Request, context: { params: Promise<{ orderId: string }> }) => {
  const { orderId } = await context.params;
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const body = await request.json().catch(() => ({}));
  const input = parseBody(editOrderSchema, body);
  const result = await editOrder(db, {
    actor,
    orderId,
    input,
    meta: {
      ip: request.headers.get('x-forwarded-for'),
      userAgent: request.headers.get('user-agent'),
    },
  });
  after(async () => {
    try {
      await dispatchOutbox(getDb());
    } catch {
      /* the outbox row stays PENDING; the next drain retries it */
    }
  });

  return jsonOk({
    order: result.order,
    totalBeforeMinor: result.totalBeforeMinor,
    totalAfterMinor: result.totalAfterMinor,
    refundedMinor: result.refundedMinor,
    balanceDueMinor: result.balanceDueMinor,
  });
});
