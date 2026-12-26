import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { listInventoryLedger } from '@/server/services/inventory-admin';
import { errors } from '@/server/errors';
import { jsonOk, route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The stock movements of one item, newest first. */
export const GET = route(async (request: Request, context: { params: Promise<{ itemId: string }> }) => {
  const { itemId } = await context.params;
  const branchId = new URL(request.url).searchParams.get('branchId');
  if (!branchId) {
    throw errors.validation('branchId is required.', [{ field: 'branchId', message: 'Missing branchId' }]);
  }
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk({ rows: await listInventoryLedger(db, { actor, branchId, itemId }) });
});
