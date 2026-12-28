import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { deleteGroup, updateGroup } from '@/server/services/modifier-admin';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const patchSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    nameAr: z.string().max(80).nullable().optional(),
    isRequired: z.boolean().optional(),
    minSelect: z.number().int().min(0).max(20).optional(),
    maxSelect: z.number().int().min(1).max(20).optional(),
    isActive: z.boolean().optional(),
  })
  .strict();

export const PATCH = route(async (request: Request, context: { params: Promise<{ groupId: string }> }) => {
  const { groupId } = await context.params;
  const input = parseBody(patchSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk(await updateGroup(db, { actor, groupId, ...input }));
});

/** Removing a group that an item still offers would leave the item asking a question it cannot answer. */
export const DELETE = route(async (request: Request, context: { params: Promise<{ groupId: string }> }) => {
  const { groupId } = await context.params;
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk(await deleteGroup(db, { actor, groupId }));
});
