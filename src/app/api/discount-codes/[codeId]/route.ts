import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { listCodeRedemptions, revokeDiscountCode } from '@/server/services/discount-code-admin';
import { clientMeta, jsonOk, route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const DELETE = route(async (request: Request, context: { params: Promise<{ codeId: string }> }) => {
  const { codeId } = await context.params;
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const code = await revokeDiscountCode(db, { actor, codeId, meta: clientMeta(request) });
  return jsonOk({ code });
});

export const GET = route(async (request: Request, context: { params: Promise<{ codeId: string }> }) => {
  const { codeId } = await context.params;
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const redemptions = await listCodeRedemptions(db, { actor, codeId });
  return jsonOk({ redemptions });
});
