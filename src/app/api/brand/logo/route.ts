import { z } from 'zod';

import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { assertCan, resolveTenantScope } from '@/server/auth/actor';
import { getBrandLogo, parseLogoDataUrl, setBrandLogo } from '@/server/services/brand';
import { writeAuditLog } from '@/server/services/audit';
import { errors } from '@/server/errors';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The cafe logo.
 *
 * GET is public because the customer site and the display need it without a
 * session; it is a logo, not data about anyone. Writing it needs admin:manage and
 * is recorded in the audit chain.
 */
export const GET = route(async () => {
  const db = getDb();
  // One cafe per deployment is the common case; the first active organisation
  // owns the logo the public pages show.
  const logo = await getBrandLogo(db, await firstTenantId());
  if (!logo) throw errors.notFound('No logo has been uploaded.');
  const [meta, base64] = logo.split(',');
  const mime = /data:([^;]+)/.exec(meta ?? '')?.[1] ?? 'image/png';
  return new Response(Buffer.from(base64 ?? '', 'base64'), {
    headers: {
      'content-type': mime,
      'cache-control': 'public, max-age=60, must-revalidate',
    },
  });
});

const schema = z.object({ dataUrl: z.string().min(32).nullable() }).strict();

export const POST = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  assertCan(actor, 'admin:manage');
  const tenantId = resolveTenantScope(actor, actor.tenantId);
  const input = parseBody(schema, await readJson(request));

  let logo: string | null = null;
  if (input.dataUrl) {
    try {
      logo = parseLogoDataUrl(input.dataUrl);
    } catch (error) {
      throw errors.validation(error instanceof Error ? error.message : 'Invalid logo.');
    }
  }

  await setBrandLogo(db, tenantId, logo);
  await writeAuditLog(db, {
    tenantId,
    branchId: null,
    actorUserId: actor.userId,
    actorRole: actor.roles.map((role) => role.code).join(','),
    action: 'brand.logo',
    entityType: 'organization',
    entityId: tenantId,
    after: { logo: logo ? 'uploaded' : 'cleared' },
  });

  return jsonOk({ saved: true, hasLogo: Boolean(logo) });
});

async function firstTenantId(): Promise<string> {
  const { getDb: db } = await import('@/db');
  const { organizations } = await import('@/db/schema');
  const rows = await db().select({ id: organizations.id }).from(organizations).limit(1);
  return rows[0]?.id ?? '';
}
