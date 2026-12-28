import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { deleteProduct, updateBranchProduct } from '@/server/services/menu-admin';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z
  .object({
    branchId: z.string().uuid(),
    is86: z.boolean().optional(),
    priceMinor: z.number().int().min(0).nullable().optional(),
  })
  .strict();

export const PATCH = route(async (request: Request, context: { params: Promise<{ productId: string }> }) => {
  const { productId } = await context.params;
  const input = parseBody(schema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const result = await updateBranchProduct(db, {
    actor,
    branchId: input.branchId,
    productId,
    is86: input.is86,
    priceMinor: input.priceMinor,
  });
  return jsonOk(result);
});

export const DELETE = route(async (request: Request, context: { params: Promise<{ productId: string }> }) => {
  const { productId } = await context.params;
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const branchId = new URL(request.url).searchParams.get('branchId') ?? undefined;
  return jsonOk(await deleteProduct(db, { actor, branchId, productId }));
});
