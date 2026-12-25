import { getDb } from '@/db';
import { createPublicOrder } from '@/server/services/create-order';
import { clientMeta, jsonOk, parseBody, readJson, requireIdempotencyKey, route } from '@/server/http/api';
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
  const body = await readJson(request);
  const idempotencyKey = requireIdempotencyKey(request, body);
  const input = parseBody(createPublicOrderSchema, body);

  const result = await createPublicOrder(getDb(), {
    input,
    idempotencyKey,
    meta: clientMeta(request),
  });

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
