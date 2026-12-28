import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { setProductModifierPrices } from '@/server/services/modifier-admin';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const putSchema = z
  .object({
    prices: z
      .array(
        z
          .object({
            modifierId: z.string().uuid(),
            priceDeltaMinor: z.number().int().min(-100_000_000).max(100_000_000),
          })
          .strict(),
      )
      .max(200),
  })
  .strict();

/**
 * What each option costs on this item.
 *
 * Sent as the whole list, the same way the groups are: the screen is the truth,
 * and an option that is not in the list falls back to the option's own price.
 */
export const PUT = route(async (request: Request, context: { params: Promise<{ productId: string }> }) => {
  const { productId } = await context.params;
  const input = parseBody(putSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk(await setProductModifierPrices(db, { actor, productId, prices: input.prices }));
});
