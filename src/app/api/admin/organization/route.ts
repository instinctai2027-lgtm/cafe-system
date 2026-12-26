import { eq } from 'drizzle-orm';
import { z } from 'zod';

import { getDb } from '@/db';
import { organizations } from '@/db/schema';
import { requireActorFromRequest, resolveTenantScope } from '@/server/auth/actor';
import { assertCan } from '@/server/auth/actor';
import { writeAuditLog } from '@/server/services/audit';
import { errors } from '@/server/errors';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const patchSchema = z.object({ name: z.string().min(2).max(80) }).strict();

/** The cafe's own name, which every screen reads instead of hard-coding one. */
export const PATCH = route(async (request: Request) => {
  const input = parseBody(patchSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  assertCan(actor, 'admin:manage');
  const tenantId = resolveTenantScope(actor, actor.tenantId);

  const before = await db
    .select({ name: organizations.name })
    .from(organizations)
    .where(eq(organizations.id, tenantId))
    .limit(1);
  if (!before[0]) throw errors.notFound('Cafe not found.');

  const name = input.name.trim();
  await db.update(organizations).set({ name, updatedAt: new Date() }).where(eq(organizations.id, tenantId));
  await writeAuditLog(db, {
    tenantId,
    actorUserId: actor.userId,
    actorRole: actor.roles.map((role) => role.code).join(','),
    action: 'organization.name_updated',
    entityType: 'organization',
    entityId: tenantId,
    before: { name: before[0].name },
    after: { name },
  });
  return jsonOk({ name });
});
