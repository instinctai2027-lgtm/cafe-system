import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { removeRecipeLine, setRecipeLine } from '@/server/services/recipe-admin';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const createSchema = z
  .object({
    branchId: z.string().uuid(),
    productId: z.string().uuid(),
    inventoryItemId: z.string().uuid(),
    quantityMilli: z.number().int().positive(),
  })
  .strict();

export const POST = route(async (request: Request) => {
  const input = parseBody(createSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk(await setRecipeLine(db, { actor, ...input }), { status: 201 });
});

const deleteSchema = z.object({ branchId: z.string().uuid(), recipeId: z.string().uuid() }).strict();

export const DELETE = route(async (request: Request) => {
  const input = parseBody(deleteSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk(await removeRecipeLine(db, { actor, ...input }));
});
