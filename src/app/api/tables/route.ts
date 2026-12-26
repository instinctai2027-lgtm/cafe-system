import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { createTable } from '@/server/services/tables';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const createSchema = z
  .object({
    branchId: z.string().uuid(),
    tableNumber: z.string().min(1).max(16),
    floor: z.string().max(40).optional(),
    zone: z.string().max(40).nullable().optional(),
    capacity: z.number().int().min(1).max(40).optional(),
  })
  .strict();

export const POST = route(async (request: Request) => {
  const input = parseBody(createSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk(await createTable(db, { actor, ...input }), { status: 201 });
});
