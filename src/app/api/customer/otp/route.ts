import { z } from 'zod';

import { getDb } from '@/db';
import { getBranchForPublicSite } from '@/server/services/public-site';
import { requestOtp } from '@/server/services/customer-auth';
import { clientIp, jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { errors } from '@/server/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z
  .object({
    branchId: z.string().uuid(),
    phone: z.string().trim().min(6).max(20),
  })
  .strict();

/**
 * Asks for a sign-in code.
 *
 * The tenant is resolved from the branch in the body, never from a tenant field:
 * a visitor cannot ask for one cafe's code while naming another.
 */
export const POST = route(async (request: Request) => {
  const input = parseBody(schema, await readJson(request));
  const db = getDb();

  const branch = await getBranchForPublicSite(db, input.branchId);
  if (!branch) throw errors.notFound('That branch was not found.');

  const result = await requestOtp(db, {
    tenantId: branch.tenantId,
    phone: input.phone,
    ip: clientIp(request),
  });

  return jsonOk({ sent: true, expiresAt: result.expiresAt });
});
