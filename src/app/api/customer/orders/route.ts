import { cookies } from 'next/headers';

import { getDb } from '@/db';
import { CUSTOMER_COOKIE, resolveCustomerSession } from '@/server/services/customer-auth';
import { createWebsiteOrder } from '@/server/services/create-order';
import { checkoutCustomerOrder } from '@/server/services/customer-checkout';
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

  // Money, points and codes are settled after the order exists, so a retry of the
  // same request finds the order it already made and does not pay twice.
  const checkout = result.replayed
    ? null
    : await checkoutCustomerOrder(db, {
        tenantId: session.tenantId,
        customerId: session.customerId,
        orderId: result.order.id,
        paymentMethod: input.paymentMethod,
        discountCode: input.discountCode ?? null,
        pointsToRedeem: input.pointsToRedeem ?? null,
      });

  return jsonOk(
    {
      order: {
        id: result.order.id,
        orderNumber: result.order.orderNumber,
        status: checkout?.order.status ?? result.order.status,
        totalMinor: checkout?.order.totalMinor ?? result.order.totalMinor,
        paidMinor: checkout?.paidMinor ?? 0,
        dueMinor: checkout?.dueMinor ?? result.order.totalMinor,
        discountMinor: checkout?.discountMinor ?? result.order.discountMinor,
        pointsUsed: checkout?.pointsUsed ?? 0,
        settled: checkout?.settled ?? false,
        currency: result.order.currency,
        paymentMethod: input.paymentMethod,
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
