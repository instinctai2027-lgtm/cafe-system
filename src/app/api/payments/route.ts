import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { listRefundablePayments } from '@/server/services/payments';
import { errors } from '@/server/errors';
import { jsonOk, route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Payments that can still be refunded at a branch, for the refunds screen. */
export const GET = route(async (request: Request) => {
  const branchId = new URL(request.url).searchParams.get('branchId');
  if (!branchId) {
    throw errors.validation('branchId is required.', [{ field: 'branchId', message: 'Missing branchId' }]);
  }
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk({ payments: await listRefundablePayments(db, { actor, branchId }) });
});
