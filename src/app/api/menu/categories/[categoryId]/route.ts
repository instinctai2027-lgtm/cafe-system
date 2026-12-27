import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { updateCategory } from '@/server/services/menu-create';
import { deleteCategory } from '@/server/services/menu-admin';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const patchSchema = z
  .object({
    name: z.string().min(2).max(80).optional(),
    nameAr: z.string().max(80).nullable().optional(),
    sortOrder: z.number().int().min(0).max(999).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

export const PATCH = route(async (request: Request, context: { params: Promise<{ categoryId: string }> }) => {
  const { categoryId } = await context.params;
  const input = parseBody(patchSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk(await updateCategory(db, { actor, categoryId, ...input }));
});

export const DELETE = route(async (request: Request, context: { params: Promise<{ categoryId: string }> }) => {
  const { categoryId } = await context.params;
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const branchId = new URL(request.url).searchParams.get('branchId') ?? undefined;
  return jsonOk(await deleteCategory(db, { actor, branchId, categoryId }));
});
