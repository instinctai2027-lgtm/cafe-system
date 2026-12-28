import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { createGroup, listModifierGroups } from '@/server/services/modifier-admin';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The groups of choices the menu offers, with their options and the items they hang on. */
export const GET = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk({ groups: await listModifierGroups(db, { actor }) });
});

const createSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
    nameAr: z.string().max(80).nullable().optional(),
    isRequired: z.boolean().optional(),
    minSelect: z.number().int().min(0).max(20).optional(),
    maxSelect: z.number().int().min(1).max(20).optional(),
  })
  .strict();

export const POST = route(async (request: Request) => {
  const input = parseBody(createSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk(await createGroup(db, { actor, ...input }), { status: 201 });
});
