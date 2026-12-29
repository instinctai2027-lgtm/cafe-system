import { after } from 'next/server';

import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { updateStationStatus } from '@/server/services/order-items';
import { clientMeta, jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { updateStationStatusSchema } from '@/server/validation/orders';
import { dispatchOutbox } from '@/server/services/webhook-dispatch';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The station's one button: start the whole ticket, or finish the whole ticket.
 *
 * The kitchen tab owns the bakery items too, so the station is expanded the same
 * way the board expands it.
 */
export const POST = route(async (request: Request, context: { params: Promise<{ orderId: string }> }) => {
  const { orderId } = await context.params;
  const input = parseBody(updateStationStatusSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const stations = input.station === 'KITCHEN' ? ['KITCHEN', 'BAKERY'] : [input.station];
  const result = await updateStationStatus(db, {
    actor,
    orderId,
    stations,
    status: input.status,
    managerPin: input.managerPin,
    reason: input.reason,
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
