import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { closeStocktake, saveCounts } from '@/server/services/stocktake';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z
  .object({
    branchId: z.string().uuid(),
    action: z.enum(['save', 'close']),
    note: z.string().trim().max(200).optional(),
    counts: z
      .array(
        z
          .object({
            inventoryItemId: z.string().uuid(),
            countedMilli: z.number().int().min(0).nullable(),
          })
          .strict(),
      )
      .max(500)
      .optional(),
  })
  .strict();

export const PATCH = route(async (request: Request, context: { params: Promise<{ stocktakeId: string }> }) => {
  const { stocktakeId } = await context.params;
  const input = parseBody(schema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);

  if (input.counts?.length) {
    await saveCounts(db, { actor, branchId: input.branchId, stocktakeId, counts: input.counts });
  }
  if (input.action === 'close') {
    return jsonOk(await closeStocktake(db, { actor, branchId: input.branchId, stocktakeId, note: input.note }));
  }
  return jsonOk({ saved: input.counts?.length ?? 0 });
});
