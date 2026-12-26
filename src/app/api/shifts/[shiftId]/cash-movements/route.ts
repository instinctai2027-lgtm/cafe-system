import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { getShiftCashSummary, listCashMovements, recordCashMovement } from '@/server/services/cash-movements';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { cashMovementSchema } from '@/server/validation/payments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async (request: Request, context: { params: Promise<{ shiftId: string }> }) => {
  const { shiftId } = await context.params;
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const [movements, summary] = await Promise.all([
    listCashMovements(db, { actor, shiftId }),
    getShiftCashSummary(db, { actor, shiftId }),
  ]);
  return jsonOk({ movements, summary });
});

export const POST = route(async (request: Request, context: { params: Promise<{ shiftId: string }> }) => {
  const { shiftId } = await context.params;
  const input = parseBody(cashMovementSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const movement = await recordCashMovement(db, { actor, shiftId, input });
  const summary = await getShiftCashSummary(db, { actor, shiftId });
  return jsonOk({ movement, summary }, { status: 201 });
});
