import { eq, sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { users } from '@/db/schema';
import { verifySecret } from '@/server/auth/password';
import { createSession, serializeSessionCookie } from '@/server/auth/session';
import { writeAuditLog } from '@/server/services/audit';
import { assertLoginAllowed, recordLoginAttempt } from '@/server/auth/login-throttle';
import { clientMeta, jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { loginSchema } from '@/server/validation/auth';
import { errors } from '@/server/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = route(async (request: Request) => {
  const input = parseBody(loginSchema, await readJson(request));
  const db = getDb();
  const meta = clientMeta(request);

  await assertLoginAllowed(db, { email: input.email, ip: meta.ip });

  const rows = await db
    .select()
    .from(users)
    .where(sql`lower(${users.email}) = ${input.email.toLowerCase()}`)
    .limit(1);
  const user = rows[0];

  // Same error for "no such user" and "wrong password": an attacker learns
  // nothing about which accounts exist.
  if (!user || !user.isActive) {
    await recordLoginAttempt(db, { email: input.email, ip: meta.ip, succeeded: false });
    throw errors.invalidCredentials();
  }
  const valid = await verifySecret(input.password, user.passwordHash);
  if (!valid) {
    await recordLoginAttempt(db, { email: input.email, ip: meta.ip, succeeded: false });
    await writeAuditLog(db, {
      tenantId: user.tenantId,
      actorUserId: null,
      action: 'auth.login_failed',
      entityType: 'user',
      entityId: user.id,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    throw errors.invalidCredentials();
  }

  await recordLoginAttempt(db, { email: input.email, ip: meta.ip, succeeded: true });
  const session = await createSession(db, {
    userId: user.id,
    tenantId: user.tenantId,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });

  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
  await writeAuditLog(db, {
    tenantId: user.tenantId,
    actorUserId: user.id,
    action: 'auth.login',
    entityType: 'user',
    entityId: user.id,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });

  return jsonOk(
    {
      userId: user.id,
      email: user.email,
      fullName: user.fullName,
      tenantId: user.tenantId,
      isPlatformAdmin: user.isPlatformAdmin,
      expiresAt: session.expiresAt.toISOString(),
    },
    { headers: { 'set-cookie': serializeSessionCookie(session.token, session.expiresAt) } },
  );
});
