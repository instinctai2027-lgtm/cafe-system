import { requireActorFromRequest } from '@/server/auth/actor';
import { getDb } from '@/db';
import { listPaymentProviders } from '@/server/payments/provider';
import { jsonOk, route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Which payment methods the build can settle today, and whether they redirect. */
export const GET = route(async (request: Request) => {
  const db = getDb();
  await requireActorFromRequest(db, request);
  return jsonOk({ providers: listPaymentProviders() });
});
