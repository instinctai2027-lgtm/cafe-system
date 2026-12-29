import { after } from 'next/server';

import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { createStaffOrder } from '@/server/services/create-order';
import { dispatchOutbox } from '@/server/services/webhook-dispatch';
import { listOrdersForActor } from '@/server/services/orders-read';
import { clientMeta, jsonOk, parseBody, readJson, requireIdempotencyKey, route } from '@/server/http/api';
import { createOrderSchema, listOrdersQuerySchema } from '@/server/validation/orders';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Staff order creation. Idempotency-Key is mandatory. */
export const POST = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const body = await readJson(request);
  const idempotencyKey = requireIdempotencyKey(request, body);
  const input = parseBody(createOrderSchema, body);

  const result = await createStaffOrder(db, {
    actor,
    input,
    idempotencyKey,
    meta: clientMeta(request),
  });

  // The event is already committed with the order. Handing it to the endpoints
  // after the response keeps the till fast, and the startup drain covers a
  // machine that is switched off before this runs.
  after(async () => {
    try {
      await dispatchOutbox(getDb());
    } catch {
      /* the outbox row stays PENDING; the next drain retries it */
    }
  });

  return jsonOk(
    { order: result.order, replayed: result.replayed },
    { status: result.replayed ? 200 : 201 },
  );
});

/** Polling list: `since` is the cursor from the previous response. */
export const GET = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const url = new URL(request.url);
  const query = parseBody(listOrdersQuerySchema, {
    branchId: url.searchParams.get('branchId') ?? '',
    status: url.searchParams.get('status') ?? undefined,
    since: url.searchParams.get('since') ?? undefined,
    station: url.searchParams.get('station') ?? undefined,
    readyToDeliver: url.searchParams.get('readyToDeliver') ?? undefined,
    outstanding: url.searchParams.get('outstanding') ?? undefined,
    limit: url.searchParams.get('limit') ?? undefined,
  });

  const result = await listOrdersForActor(db, {
    actor,
    query: {
      branchId: query.branchId,
      statuses: query.status,
      since: query.since,
      station: query.station,
      readyToDeliver: query.readyToDeliver,
      outstandingOnly: query.outstanding,
      limit: query.limit,
    },
  });

  return jsonOk({ orders: result.orders, nextSince: result.nextSince });
});
