import { z } from 'zod';
import { getDb } from '@/db';
import { createSession, serializeSessionCookie } from '@/server/auth/session';
import { clientMeta, jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { isSetupComplete, runSetup } from '@/server/services/setup';
import { errors } from '@/server/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Creates the first organisation, branch and owner.
 *
 * Public by necessity - there is nobody to sign in as yet - so it does nothing at
 * all once the cafe exists: the second call is refused, whoever makes it.
 */
const setupSchema = z
  .object({
    organizationName: z.string().trim().min(2).max(80),
    branchName: z.string().trim().min(2).max(80),
    ownerName: z.string().trim().min(2).max(80),
    email: z.string().trim().email().max(160),
    password: z.string().min(8, 'Use at least 8 characters').max(200),
    timezone: z.string().trim().min(3).max(64).optional(),
    currency: z.string().trim().length(3).optional(),
  })
  .strict();

export const POST = route(async (request: Request) => {
  const db = getDb();
  if (await isSetupComplete(db)) throw errors.conflict('This cafe is already set up.');

  const input = parseBody(setupSchema, await readJson(request));
  const result = await runSetup(db, input);
  const meta = clientMeta(request);
  const session = await createSession(db, {
    userId: result.userId,
    tenantId: result.tenantId,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });

  return jsonOk(
    { tenantId: result.tenantId, branchId: result.branchId, userId: result.userId },
    { status: 201, headers: { 'set-cookie': serializeSessionCookie(session.token, session.expiresAt) } },
  );
});

export const GET = route(async () => {
  const db = getDb();
  return jsonOk({ complete: await isSetupComplete(db) });
});
