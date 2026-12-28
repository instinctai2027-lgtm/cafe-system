import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { previewDiscountCode } from '@/server/services/discount-code-admin';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z
  .object({
    code: z.string().min(1).max(32),
    orderId: z.string().uuid().optional(),
    /** The till's running subtotal, for a preview before the order exists. */
    subtotalMinor: z.number().int().min(0).max(100_000_000).optional(),
  })
  .strict();

export const POST = route(async (request: Request) => {
  const input = parseBody(schema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const preview = await previewDiscountCode(db, {
    actor,
    code: input.code,
    orderId: input.orderId,
    subtotalMinor: input.subtotalMinor,
  });
  return jsonOk({ preview });
});
