import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { lastOrderForActor } from '@/server/services/last-order';
import { jsonOk, route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The signed-in person's most recent order in a branch, for a one-tap repeat. */
export const GET = route(async (request: Request) => {
  const url = new URL(request.url);
  const branchId = url.searchParams.get('branchId') ?? '';
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const last = await lastOrderForActor(db, { actor, branchId });
  return jsonOk({ last });
});
