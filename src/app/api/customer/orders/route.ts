import { cookies } from 'next/headers';

import { getDb } from '@/db';
import { CUSTOMER_COOKIE, resolveCustomerSession } from '@/server/services/customer-auth';
import { createWebsiteOrder } from '@/server/services/create-order';
import { createWebsiteOrderSchema } from '@/server/validation/orders';
import {
  clientMeta,
  jsonOk,
  parseBody,
  readJson,
  requireIdempotencyKey,
  route,
} from '@/server/http/api';
import { errors } from '@/server/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * An order placed on the customer website.
 *
 * The customer comes from the session, the tenant from the branch, and prices,
 * discounts and totals are computed on the server. The client's expected total
 * is compared, not trusted, and the idempotency key makes a retry safe.
 */
export const POST = route(async (request: Request) => {
  const store = await cookies();
  const token = store.get(CUSTOMER_COOKIE)?.value;
  if (!token) throw errors.unauthenticated('Sign in to place an order.');

  const db = getDb();
  const session = await resolveCustomerSession(db, token);
  if (!session) throw errors.unauthenticated('Your session ended. Sign in again.');
  if (session.status !== 'ACTIVE') throw errors.forbidden('This account is suspended.');

  const body = await readJson(request);
  const idempotencyKey = requireIdempotencyKey(request, body);
  const input = parseBody(createWebsiteOrderSchema, body);

  const result = await createWebsiteOrder(db, {
    tenantId: session.tenantId,
    customerId: session.customerId,
    branchId: input.branchId,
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
        totalMinor: result.order.totalMinor,
        currency: result.order.currency,
        paymentMethod: 'CASH',
        items: result.order.items.map((item) => ({
          productName: item.productName,
          quantity: item.quantity,
          lineTotalMinor: item.lineTotalMinor,
        })),
      },
      replayed: result.replayed,
    },
    { status: result.replayed ? 200 : 201 },
  );
});
