import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import {
  resetPersonSecret,
  setPaymentDetails,
  setPersonActive,
  setPersonRole,
} from '@/server/services/users-admin';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z
  .object({
    roleCode: z.enum(['BRANCH_MANAGER', 'CASHIER', 'WAITER', 'BARISTA']).optional(),
    branchId: z.string().uuid().nullable().optional(),
    isActive: z.boolean().optional(),
    password: z.string().min(10).optional(),
    pin: z.string().regex(/^\d{4,6}$/).nullable().optional(),
    walletNumber: z.string().max(40).nullable().optional(),
    instapayHandle: z.string().max(80).nullable().optional(),
  })
  .strict();

export const PATCH = route(async (request: Request, context: { params: Promise<{ userId: string }> }) => {
  const { userId } = await context.params;
  const input = parseBody(schema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);

  if (typeof input.isActive === 'boolean') {
    await setPersonActive(db, { actor, userId, isActive: input.isActive });
  }
  if (input.roleCode) {
    await setPersonRole(db, { actor, userId, roleCode: input.roleCode, branchId: input.branchId ?? null });
  }
  if (input.walletNumber !== undefined || input.instapayHandle !== undefined) {
    await setPaymentDetails(db, {
      actor,
      userId,
      walletNumber: input.walletNumber,
      instapayHandle: input.instapayHandle,
    });
  }
  if (input.password !== undefined || input.pin !== undefined) {
    await resetPersonSecret(db, { actor, userId, password: input.password, pin: input.pin });
  }
  return jsonOk({ userId });
});
