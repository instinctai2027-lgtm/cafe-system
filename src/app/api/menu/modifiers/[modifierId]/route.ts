import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { deleteModifier, updateModifier } from '@/server/services/modifier-admin';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const patchSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    nameAr: z.string().max(80).nullable().optional(),
    priceDeltaMinor: z.number().int().min(-1_000_000).max(1_000_000).optional(),
    isDefault: z.boolean().optional(),
    isActive: z.boolean().optional(),
    inventoryItemId: z.string().uuid().nullable().optional(),
    inventoryQuantityMilli: z.number().int().min(0).nullable().optional(),
  })
  .strict();

export const PATCH = route(async (request: Request, context: { params: Promise<{ modifierId: string }> }) => {
  const { modifierId } = await context.params;
  const input = parseBody(patchSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk(await updateModifier(db, { actor, modifierId, ...input }));
});

export const DELETE = route(async (request: Request, context: { params: Promise<{ modifierId: string }> }) => {
  const { modifierId } = await context.params;
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk(await deleteModifier(db, { actor, modifierId }));
});
