import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import {
  canSeeDrawerTotals,
  getShiftCashSummary,
  listCashMovements,
  recordCashMovement,
  shiftBranchId,
} from '@/server/services/cash-movements';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { cashMovementSchema } from '@/server/validation/payments';

export const runtime = 'nodejs';

export const dynamic = 'force-dynamic';

export const GET = route(async (request: Request, context: { params: Promise<{ shiftId: string }> }) => {
  const { shiftId } = await context.params;
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const movements = await listCashMovements(db, { actor, shiftId });
  // The expected cash is a manager's figure, never the counter's.
  const summary = canSeeDrawerTotals(actor, await shiftBranchId(db, { actor, shiftId }))
    ? await getShiftCashSummary(db, { actor, shiftId })
    : null;
  return jsonOk({ movements, summary });
});

export const POST = route(async (request: Request, context: { params: Promise<{ shiftId: string }> }) => {
  const { shiftId } = await context.params;
  const input = parseBody(cashMovementSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const movement = await recordCashMovement(db, { actor, shiftId, input });
  const movements = await listCashMovements(db, { actor, shiftId });
  const summary = canSeeDrawerTotals(actor, await shiftBranchId(db, { actor, shiftId }))
    ? await getShiftCashSummary(db, { actor, shiftId })
    : null;
  return jsonOk({ movement, movements, summary }, { status: 201 });
});
