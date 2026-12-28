import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { deleteTable, updateTable } from '@/server/services/tables';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const patchSchema = z
  .object({
    tableNumber: z.string().min(1).max(16).optional(),
    floor: z.string().max(40).optional(),
    zone: z.string().max(40).nullable().optional(),
    capacity: z.number().int().min(1).max(40).optional(),
    isActive: z.boolean().optional(),
    rotateToken: z.boolean().optional(),
  })
  .strict();

export const PATCH = route(async (request: Request, context: { params: Promise<{ tableId: string }> }) => {
  const { tableId } = await context.params;
  const input = parseBody(patchSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk(await updateTable(db, { actor, tableId, ...input }));
});

/** Removes a table: refused while it is occupied or has an unpaid order. */
export const DELETE = route(async (request: Request, context: { params: Promise<{ tableId: string }> }) => {
  const { tableId } = await context.params;
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk(await deleteTable(db, { actor, tableId }));
});
