import { z } from 'zod';

import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { deliverByScan } from '@/server/services/scan-deliver';
import { clientMeta, jsonOk, parseBody, readJson, route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z
  .object({
    branchId: z.string().uuid(),
    /** Whatever the scanner typed: the order number or the receipt's token. */
    code: z.string().trim().min(1).max(120),
  })
  .strict();

/** Hand an order over by scanning its receipt. */
export const POST = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const input = parseBody(schema, await readJson(request));
  void clientMeta(request);
  const result = await deliverByScan(db, {
    actor,
    branchId: input.branchId,
    code: input.code,
  });
  return jsonOk({ order: result.order, via: result.via });
});
