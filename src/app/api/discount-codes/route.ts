import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { createDiscountCode, listDiscountCodes } from '@/server/services/discount-code-admin';
import { clientMeta, jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const createSchema = z
  .object({
    code: z.string().min(3).max(32),
    mode: z.enum(['ONE_TIME', 'STANDING']),
    kind: z.enum(['PERCENT', 'AMOUNT']),
    value: z.number().int().positive(),
    reason: z.string().min(3).max(200),
    label: z.string().max(60).optional(),
    branchId: z.string().uuid().nullish(),
    expiresAt: z.string().datetime().nullish(),
    maxUses: z.number().int().positive().max(100000).nullish(),
  })
  .strict();

export const GET = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const codes = await listDiscountCodes(db, { actor });
  return jsonOk({ codes });
});

export const POST = route(async (request: Request) => {
  const input = parseBody(createSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const code = await createDiscountCode(db, {
    actor,
    code: input.code,
    mode: input.mode,
    kind: input.kind,
    value: input.value,
    reason: input.reason,
    label: input.label,
    branchId: input.branchId ?? null,
    expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
    maxUses: input.maxUses ?? null,
    meta: clientMeta(request),
  });
  return jsonOk({ code }, { status: 201 });
});
