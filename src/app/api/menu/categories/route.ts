import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { createCategory } from '@/server/services/menu-create';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const createSchema = z
  .object({
    name: z.string().min(2).max(80),
    nameAr: z.string().max(80).nullable().optional(),
    sortOrder: z.number().int().min(0).max(999).optional(),
  })
  .strict();

export const POST = route(async (request: Request) => {
  const input = parseBody(createSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk(await createCategory(db, { actor, input }), { status: 201 });
});
