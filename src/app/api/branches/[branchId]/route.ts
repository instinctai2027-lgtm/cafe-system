import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { updateBranchSettings } from '@/server/services/branches';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const patchSchema = z
  .object({
    name: z.string().min(2).optional(),
    currency: z.string().length(3).optional(),
    timezone: z.string().min(3).optional(),
    taxRateBp: z.number().int().min(0).max(10_000).optional(),
    serviceChargeBp: z.number().int().min(0).max(10_000).optional(),
    address: z.string().max(200).nullable().optional(),
    phone: z.string().max(40).nullable().optional(),
    receiptHeader: z.string().max(120).nullable().optional(),
    receiptFooter: z.string().max(200).nullable().optional(),
    isActive: z.boolean().optional(),
    serviceMode: z.enum(['WAITER_SERVICE', 'SELF_SERVICE']).optional(),
    loyaltyPointsPerUnit: z.number().int().min(0).max(10_000).optional(),
    loyaltyMaxRedeemBp: z.number().int().min(0).max(10_000).optional(),
    loyaltyPointValueMinor: z.number().int().min(0).max(100_000).optional(),
  })
  .strict();

export const PATCH = route(async (request: Request, context: { params: Promise<{ branchId: string }> }) => {
  const { branchId } = await context.params;
  const input = parseBody(patchSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk(await updateBranchSettings(db, { actor, branchId, ...input }));
});
