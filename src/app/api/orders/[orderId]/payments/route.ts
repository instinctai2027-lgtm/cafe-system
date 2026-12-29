import { after } from 'next/server';

import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { recordPayment } from '@/server/services/payments';
import { clientMeta, jsonOk, parseBody, readJson, requireIdempotencyKey, route } from '@/server/http/api';
import { recordPaymentSchema } from '@/server/validation/payments';
import { dispatchOutbox } from '@/server/services/webhook-dispatch';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = route(async (request: Request, context: { params: Promise<{ orderId: string }> }) => {
  const { orderId } = await context.params;
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const body = await readJson(request);
  const idempotencyKey = requireIdempotencyKey(request, body);
  const input = parseBody(recordPaymentSchema, body);

  const result = await recordPayment(db, {
    actor,
    orderId,
    input,
    idempotencyKey,
    meta: clientMeta(request),
  });

  after(async () => {
    try {
      await dispatchOutbox(getDb());
    } catch {
      /* the outbox row stays PENDING; the next drain retries it */
    }
  });

  return jsonOk(
    {
      payment: result.payment,
      order: result.order,
      fullyPaid: result.fullyPaid,
      // What goes back to the customer out of the note they handed over.
      changeMinor: result.changeMinor,
    },
    { status: 201 },
  );
});
