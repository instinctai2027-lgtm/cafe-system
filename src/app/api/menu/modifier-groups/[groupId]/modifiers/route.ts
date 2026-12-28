import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { createModifier } from '@/server/services/modifier-admin';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const createSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    nameAr: z.string().max(80).nullable().optional(),
    // May be negative: taking the milk out is a discount, not a charge.
    priceDeltaMinor: z.number().int().min(-1_000_000).max(1_000_000).optional(),
    isDefault: z.boolean().optional(),
    inventoryItemId: z.string().uuid().nullable().optional(),
    inventoryQuantityMilli: z.number().int().min(0).nullable().optional(),
  })
  .strict();

export const POST = route(async (request: Request, context: { params: Promise<{ groupId: string }> }) => {
  const { groupId } = await context.params;
  const input = parseBody(createSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk(await createModifier(db, { actor, groupId, ...input }), { status: 201 });
});
