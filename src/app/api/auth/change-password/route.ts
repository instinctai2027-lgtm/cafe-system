import { and, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import { getDb } from '@/db';
import { sessions, users } from '@/db/schema';
import { requireActorFromRequest } from '@/server/auth/actor';
import { hashSecret, verifySecret } from '@/server/auth/password';
import { errors } from '@/server/errors';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const schema = z
  .object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(10).max(200),
  })
  .strict();

/**
 * Sets the signed-in person's own password.
 *
 * The current password is required even though the session is already trusted:
 * a session left open on a tablet is exactly how somebody else would otherwise
 * change the password of the account they found.
 *
 * Changing it clears `must_change_password`, which is what the app sets when a
 * manager or a script chose the password for somebody else, and it revokes every
 * other session on the account so the old password stops working anywhere.
 */
export const POST = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const input = parseBody(schema, await readJson(request));

  const rows = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, actor.userId)).limit(1);
  const row = rows[0];
  if (!row) throw errors.notFound('Account not found.');
  if (!(await verifySecret(input.currentPassword, row.passwordHash))) {
    throw errors.invalidCredentials('The current password is not correct.');
  }
  if (await verifySecret(input.newPassword, row.passwordHash)) {
    throw errors.validation('Choose a password you have not used before.');
  }

  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({ passwordHash: await hashSecret(input.newPassword), mustChangePassword: false, updatedAt: new Date() })
      .where(eq(users.id, actor.userId));
    await tx
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.userId, actor.userId), ne(sessions.id, actor.sessionId)));
  });

  return jsonOk({ changed: true });
});
