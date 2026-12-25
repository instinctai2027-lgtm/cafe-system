import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { getDiscountCode, listCodeRedemptions, revokeDiscountCode } from '@/server/services/discount-code-admin';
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
  const [code, redemptions] = await Promise.all([
    getDiscountCode(db, { actor, codeId }),
    listCodeRedemptions(db, { actor, codeId }),
  ]);
  return jsonOk({ code, redemptions });
});
