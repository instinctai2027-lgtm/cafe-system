import { z } from 'zod';

import { getDb } from '@/db';
import { getBranchForPublicSite } from '@/server/services/public-site';
import {
  serializeClearedCustomerCookie,
  serializeCustomerCookie,
  verifyOtp,
} from '@/server/services/customer-auth';
import { clientIp, jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { errors } from '@/server/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z
  .object({
    branchId: z.string().uuid(),
    phone: z.string().trim().min(6).max(20),
    code: z.string().trim().regex(/^\d{6}$/),
    /** Sent on the second call for a phone that has no account yet. */
    name: z.string().trim().min(2).max(120).optional(),
  })
  .strict();

/** Verifies the code and opens a customer session, separate from any staff session. */
export const POST = route(async (request: Request) => {
  const input = parseBody(schema, await readJson(request));
  const db = getDb();

  const branch = await getBranchForPublicSite(db, input.branchId);
  if (!branch) throw errors.notFound('That branch was not found.');

  const session = await verifyOtp(db, {
    tenantId: branch.tenantId,
    phone: input.phone,
    code: input.code,
    name: input.name ?? null,
    ip: clientIp(request),
    userAgent: request.headers.get('user-agent'),
  });

  return jsonOk(
    {
      customer: { id: session.customerId, name: session.name, phone: session.phone, barcode: session.barcode },
      expiresAt: session.expiresAt,
    },
    {
      headers: {
        'set-cookie': serializeCustomerCookie(session.token, new Date(session.expiresAt)),
      },
    },
  );
});

/** Signs the customer out. */
export const DELETE = route(async () => {
  return jsonOk({ signedOut: true }, { headers: { 'set-cookie': serializeClearedCustomerCookie() } });
});
