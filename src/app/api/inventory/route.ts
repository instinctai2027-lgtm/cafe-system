import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { listInventory } from '@/server/services/inventory-admin';
import { resolveTenantScope } from '@/server/auth/actor';
import { jsonOk, route } from '@/server/http/api';
import { errors } from '@/server/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async (request: Request) => {
  const branchId = new URL(request.url).searchParams.get('branchId');
  if (!branchId) {
    throw errors.validation('branchId is required.', [{ field: 'branchId', message: 'Missing branchId' }]);
  }
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const tenantId = resolveTenantScope(actor, actor.tenantId);
  return jsonOk({ items: await listInventory(db, { tenantId, branchId }) });
});
