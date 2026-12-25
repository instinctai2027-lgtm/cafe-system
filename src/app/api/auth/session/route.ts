import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { permissionsFor } from '@/server/auth/permissions';
import { jsonOk, route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async (request: Request) => {
  const actor = await requireActorFromRequest(getDb(), request);
  return jsonOk({
    userId: actor.userId,
    email: actor.email,
    fullName: actor.fullName,
    tenantId: actor.tenantId,
    isPlatformAdmin: actor.isPlatformAdmin,
    roles: actor.roles,
    branchIds: actor.branchIds,
    permissions: [...permissionsFor(actor.roles)],
    expiresAt: actor.expiresAt.toISOString(),
  });
});
