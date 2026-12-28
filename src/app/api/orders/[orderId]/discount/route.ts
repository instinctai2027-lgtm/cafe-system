import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { applyOrderDiscount, removeOrderDiscount } from '@/server/services/discounts';
import { clientMeta, jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const applySchema = z
  .object({
    kind: z.enum(['PERCENT', 'AMOUNT']).optional(),
    value: z.number().int().positive().optional(),
    reason: z.string().min(3).max(200).optional(),
    managerPin: z.string().regex(/^\d{4,6}$/).optional(),
    /** A manager-issued code; when present it decides the value. */
    code: z.string().min(3).max(32).optional(),
  })
  .strict()
  .refine((value) => Boolean(value.code) || (value.kind && value.value && value.reason), {
    message: 'Send either a code, or a kind, value and reason.',
  });

const removeSchema = z.object({ managerPin: z.string().regex(/^\d{4,6}$/).optional() }).strict();

export const POST = route(async (request: Request, context: { params: Promise<{ orderId: string }> }) => {
  const { orderId } = await context.params;
  const input = parseBody(applySchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const order = await applyOrderDiscount(db, { actor, orderId, ...input, meta: clientMeta(request) });
  return jsonOk({ order }, { status: 201 });
});

export const DELETE = route(async (request: Request, context: { params: Promise<{ orderId: string }> }) => {
  const { orderId } = await context.params;
  const body = await readJson(request).catch(() => ({}));
  const input = parseBody(removeSchema, body ?? {});
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const order = await removeOrderDiscount(db, { actor, orderId, managerPin: input.managerPin, meta: clientMeta(request) });
  return jsonOk({ order });
});
