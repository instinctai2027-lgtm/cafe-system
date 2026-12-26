import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { createProduct } from '@/server/services/menu-create';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const createSchema = z
  .object({
    categoryId: z.string().uuid(),
    name: z.string().min(2).max(80),
    nameAr: z.string().max(80).nullable().optional(),
    sku: z.string().max(48).nullable().optional(),
    description: z.string().max(280).nullable().optional(),
    basePriceMinor: z.number().int().min(0).max(10_000_000),
    station: z.enum(['KITCHEN', 'BAR', 'NONE']).optional(),
    imageUrl: z.string().max(400).nullable().optional(),
    sortOrder: z.number().int().min(0).max(999).optional(),
  })
  .strict();

export const POST = route(async (request: Request) => {
  const input = parseBody(createSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk(await createProduct(db, { actor, input }), { status: 201 });
});
