import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { adjustStock } from '@/server/services/inventory-admin';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z
  .object({
    branchId: z.string().uuid(),
    deltaMilli: z.number().int().refine((value) => value !== 0, 'Adjustment must not be zero'),
    note: z.string().trim().max(200).optional(),
    reason: z.enum(['MANUAL_ADJUSTMENT', 'WASTAGE']).optional(),
    wasteKind: z.enum(['WASTAGE', 'HOSPITALITY', 'STAFF']).optional(),
  })
  .strict();

export const POST = route(async (request: Request, context: { params: Promise<{ itemId: string }> }) => {
  const { itemId } = await context.params;
  const input = parseBody(schema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const result = await adjustStock(db, {
    actor,
    branchId: input.branchId,
    inventoryItemId: itemId,
    deltaMilli: input.deltaMilli,
    note: input.note,
    reason: input.reason,
    wasteKind: input.wasteKind,
  });
  return jsonOk(result);
});
