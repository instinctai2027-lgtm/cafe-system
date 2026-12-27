import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { createBranch, listBranchesForActor } from '@/server/services/branches';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const createSchema = z
  .object({
    name: z.string().min(2),
    code: z.string().min(2).max(32),
    currency: z.string().length(3).optional(),
    timezone: z.string().min(3).optional(),
    taxRateBp: z.number().int().min(0).max(10_000).optional(),
    serviceChargeBp: z.number().int().min(0).max(10_000).optional(),
    address: z.string().max(200).nullable().optional(),
    phone: z.string().max(40).nullable().optional(),
    receiptHeader: z.string().max(120).nullable().optional(),
    receiptFooter: z.string().max(200).nullable().optional(),
  })
  .strict();

export const GET = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk({ branches: await listBranchesForActor(db, actor) });
});

export const POST = route(async (request: Request) => {
  const input = parseBody(createSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk(await createBranch(db, { actor, ...input }), { status: 201 });
});
