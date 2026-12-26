import { z } from 'zod';

import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { publishDisplayOrder } from '@/server/services/display';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z
  .object({
    branchId: z.string().uuid(),
    orderId: z.string().uuid().nullable(),
    /** What the till is asking the customer to do: EWALLET/INSTAPAY show the number. */
    paymentMode: z.enum(['CASH', 'CARD', 'WALLET', 'EWALLET', 'INSTAPAY']).nullable().optional(),
  })
  .strict();

/** The cashier tells the screen behind the counter which order they are on. */
export const POST = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const input = parseBody(schema, await readJson(request));
  await publishDisplayOrder(db, {
    actor,
    branchId: input.branchId,
    orderId: input.orderId,
    paymentMode: input.paymentMode ?? null,
  });
  return jsonOk({ published: true });
});
