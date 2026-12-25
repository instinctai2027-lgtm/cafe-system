import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { createStaffOrder } from '@/server/services/create-order';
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
    limit: url.searchParams.get('limit') ?? undefined,
  });

  const result = await listOrdersForActor(db, {
    actor,
    query: {
      branchId: query.branchId,
      statuses: query.status,
      since: query.since,
      station: query.station,
      limit: query.limit,
    },
  });

  return jsonOk({ orders: result.orders, nextSince: result.nextSince });
});
