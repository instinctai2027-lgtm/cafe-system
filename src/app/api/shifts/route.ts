import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { getOpenShift, openShift } from '@/server/services/shifts';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { openShiftSchema } from '@/server/validation/payments';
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
  return jsonOk({ shift: await getOpenShift(db, { actor, branchId }) });
});

export const POST = route(async (request: Request) => {
  const input = parseBody(openShiftSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk({ shift: await openShift(db, { actor, input }) }, { status: 201 });
});
