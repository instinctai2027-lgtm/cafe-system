import { z } from 'zod';

import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { publishDisplayDraft } from '@/server/services/display';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z
  .object({
    branchId: z.string().uuid(),
    draft: z
      .object({
        items: z
          .array(
            z
              .object({
                name: z.string().max(80),
                quantity: z.number().int().min(1).max(99),
                unitMinor: z.number().int().min(0),
                lineTotalMinor: z.number().int().min(0),
              })
              .strict(),
          )
          .max(60),
        subtotalMinor: z.number().int().min(0),
      })
      .strict()
      .nullable(),
  })
  .strict();

/** The running list the customer sees while the cashier is still adding items. */
export const POST = route(async (request: Request) => {
  const input = parseBody(schema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  await publishDisplayDraft(db, { actor, branchId: input.branchId, draft: input.draft });
  return jsonOk({ published: true });
});
