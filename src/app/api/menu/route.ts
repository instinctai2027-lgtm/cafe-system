import { getDb } from '@/db';
import { requireActorFromRequest, assertBranchAccess, resolveTenantScope } from '@/server/auth/actor';
import { getBranchMenu } from '@/server/services/menu';
import { jsonOk, route } from '@/server/http/api';
import { errors } from '@/server/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async (request: Request) => {
  const url = new URL(request.url);
  const branchId = url.searchParams.get('branchId');
  if (!branchId) {
    throw errors.validation('branchId is required.', [{ field: 'branchId', message: 'Missing branchId' }]);
  }
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const tenantId = resolveTenantScope(actor, actor.tenantId);
  assertBranchAccess(actor, tenantId, branchId);
  const menu = await getBranchMenu(db, { tenantId, branchId });
  return jsonOk(menu);
});
