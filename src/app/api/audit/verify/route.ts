import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { verifyAuditChain } from '@/server/services/audit-read';
import { jsonOk, route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Verify the caller's own tenant chain.
 *
 * Scoped to the actor's tenant, never to a tenant id from the query string: the
 * only tenant a manager can audit is their own. Platform administrators verify
 * the platform chain.
 */
export const GET = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const verification = await verifyAuditChain(db, { actor });
  return jsonOk(verification, { status: verification.ok ? 200 : 409 });
});
