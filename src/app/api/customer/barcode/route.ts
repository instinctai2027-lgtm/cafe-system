import { cookies } from 'next/headers';

import { getDb } from '@/db';
import { CUSTOMER_COOKIE, resolveCustomerSession } from '@/server/services/customer-auth';
import { rotateCustomerBarcode } from '@/server/services/customers';
import { jsonOk, route } from '@/server/http/api';
import { errors } from '@/server/errors';
import { enforceRateLimit } from '@/server/http/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Replaces the signed-in customer's barcode.
 *
 * For the case the barcode leaked - a photo, a shared screenshot - the customer
 * makes a new one and the old one stops working at once. Rate limited so a
 * script cannot churn barcodes, and the change is written to the audit log.
 */
export const POST = route(async () => {
  const store = await cookies();
  const token = store.get(CUSTOMER_COOKIE)?.value;
  if (!token) throw errors.unauthenticated('Sign in to change your barcode.');

  const db = getDb();
  const session = await resolveCustomerSession(db, token);
  if (!session) throw errors.unauthenticated('Your session ended. Sign in again.');

  await enforceRateLimit(`barcode:rotate:${session.customerId}`, { limit: 3, windowSeconds: 3600 }, db);

  const barcode = await rotateCustomerBarcode(db, {
    tenantId: session.tenantId,
    customerId: session.customerId,
  });

  return jsonOk({ barcode });
});
