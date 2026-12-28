import { after } from 'next/server';

import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { updateItemStatus } from '@/server/services/order-items';
import { clientMeta, jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { updateItemStatusSchema } from '@/server/validation/orders';
import { dispatchOutbox } from '@/server/services/webhook-dispatch';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = route(
  async (request: Request, context: { params: Promise<{ orderId: string; itemId: string }> }) => {
    const { orderId, itemId } = await context.params;
    const input = parseBody(updateItemStatusSchema, await readJson(request));
    const db = getDb();
    const actor = await requireActorFromRequest(db, request);
    const result = await updateItemStatus(db, {
      actor,
      orderId,
      itemId,
      status: input.status,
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
  },
);
