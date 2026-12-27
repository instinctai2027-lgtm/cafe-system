import { cookies } from 'next/headers';

import { getDb } from '@/db';
import { CUSTOMER_COOKIE, resolveCustomerSession } from '@/server/services/customer-auth';
import { getCustomerAccount } from '@/server/services/customer-ledger';
import { jsonOk, route } from '@/server/http/api';
import { errors } from '@/server/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The signed-in customer's own page: profile, wallet, points, orders. */
export const GET = route(async () => {
  const store = await cookies();
  const token = store.get(CUSTOMER_COOKIE)?.value;
  if (!token) throw errors.unauthenticated('Sign in to see your account.');

  const db = getDb();
  const session = await resolveCustomerSession(db, token);
  if (!session) throw errors.unauthenticated('Your session ended. Sign in again.');
  if (session.status !== 'ACTIVE') throw errors.forbidden('This account is suspended.');

  const account = await getCustomerAccount(db, {
    tenantId: session.tenantId,
    customerId: session.customerId,
    name: session.name,
    phone: session.phone,
    barcode: session.barcode,
    createdAt: session.createdAt,
  });

  return jsonOk(account);
});
