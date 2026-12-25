import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { applyItemDiscount, removeItemDiscount } from '@/server/services/item-discounts';
import { clientMeta, jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const applySchema = z
  .object({
    kind: z.enum(['PERCENT', 'AMOUNT']),
    value: z.number().int().positive(),
    reason: z.string().min(3).max(200),
    managerPin: z.string().regex(/^\d{4,6}$/).optional(),
  })
  .strict();

const removeSchema = z.object({ managerPin: z.string().regex(/^\d{4,6}$/).optional() }).strict();

export const POST = route(
  async (request: Request, context: { params: Promise<{ orderId: string; itemId: string }> }) => {
    const { orderId, itemId } = await context.params;
    const input = parseBody(applySchema, await readJson(request));
    const db = getDb();
    const actor = await requireActorFromRequest(db, request);
    const order = await applyItemDiscount(db, { actor, orderId, itemId, ...input, meta: clientMeta(request) });
    return jsonOk({ order }, { status: 201 });
  },
);

export const DELETE = route(
  async (request: Request, context: { params: Promise<{ orderId: string; itemId: string }> }) => {
    const { orderId, itemId } = await context.params;
    const body = await readJson(request).catch(() => ({}));
    const input = parseBody(removeSchema, body ?? {});
    const db = getDb();
    const actor = await requireActorFromRequest(db, request);
    const order = await removeItemDiscount(db, { orderId, itemId, actor, managerPin: input.managerPin, meta: clientMeta(request) });
    return jsonOk({ order });
  },
);
