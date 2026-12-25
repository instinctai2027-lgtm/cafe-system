import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { closeShift } from '@/server/services/shifts';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { closeShiftSchema } from '@/server/validation/payments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = route(async (request: Request, context: { params: Promise<{ shiftId: string }> }) => {
  const { shiftId } = await context.params;
  const input = parseBody(closeShiftSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const result = await closeShift(db, { actor, shiftId, input });
  return jsonOk({ shift: result.shift, zReport: result.zReport });
});
