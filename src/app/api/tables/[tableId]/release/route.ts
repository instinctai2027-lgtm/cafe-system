import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { freeTableManually } from '@/server/services/table-override';
import { clientMeta, jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { freeTableSchema } from '@/server/validation/tables';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Mark a table free by hand.
 *
 * Call it without a PIN first. If the table still has an order owing money the
 * answer is 403 MANAGER_APPROVAL_REQUIRED and the message names that order and
 * the amount; the same request with a manager PIN cancels the order and frees
 * the table.
 */
export const POST = route(async (request: Request, context: { params: Promise<{ tableId: string }> }) => {
  const { tableId } = await context.params;
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const input = parseBody(freeTableSchema, await readJson(request));
  const result = await freeTableManually(db, { actor, tableId, input, meta: clientMeta(request) });
  return jsonOk(result);
});
