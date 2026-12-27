import { getDb } from '@/db';
import { createPublicOrder } from '@/server/services/create-order';
import {
  clientMeta,
  jsonOk,
  parseBody,
  readJson,
  requireIdempotencyKey,
  route,
} from '@/server/http/api';
import { RATE_LIMITS, enforceRateLimit, publicRateLimitBucket } from '@/server/http/rate-limit';
import { createPublicOrderSchema } from '@/server/validation/orders';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Customer ordering from a table QR code or a kiosk.
 *
 * No session, no staff data: the QR/kiosk token is the whole authorization, and
 * the response carries only what the customer needs to see.
 */
export const POST = route(async (request: Request) => {
  const meta = clientMeta(request);
  const body = await readJson(request);
  const idempotencyKey = requireIdempotencyKey(request, body);
  const input = parseBody(createPublicOrderSchema, body);

  const db = getDb();

  // Counted before any work: the IP as the coarse limit, the table's own token
  // as the precise one, so a single phone cannot flood the kitchen and a shared
  // cafe Wi-Fi does not spend every table's allowance at once.
  for (const bucket of publicRateLimitBucket('order', meta.ip, input.qrToken ?? input.kioskToken ?? null)) {
    await enforceRateLimit(bucket, RATE_LIMITS.publicOrder, db);
  }

  const result = await createPublicOrder(db, { input, idempotencyKey, meta });

  return jsonOk(
    {
      order: {
        id: result.order.id,
        orderNumber: result.order.orderNumber,
        status: result.order.status,
        currency: result.order.currency,
        subtotalMinor: result.order.subtotalMinor,
        taxMinor: result.order.taxMinor,
        serviceChargeMinor: result.order.serviceChargeMinor,
        totalMinor: result.order.totalMinor,
        items: result.order.items.map((item) => ({
          productName: item.productName,
          quantity: item.quantity,
          lineTotalMinor: item.lineTotalMinor,
          modifiers: item.modifiers.map((modifier) => modifier.name),
          notes: item.notes,
        })),
      },
      replayed: result.replayed,
    },
    { status: result.replayed ? 200 : 201 },
  );
});
