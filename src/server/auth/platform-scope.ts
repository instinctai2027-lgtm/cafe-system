import { cookies } from 'next/headers';
import { and, asc, eq } from 'drizzle-orm';

import { getDb } from '@/db';
import { organizations } from '@/db/schema';
import type { SessionActor } from '@/server/auth/session';

/**
 * Which organisation a platform administrator is working on.
 *
 * A platform administrator belongs to no organisation - that is what makes the
 * account able to see all of them - so every tenant-scoped screen has to be told
 * one. Without this the account hit "A platform administrator must specify the
 * organization to act on" on the first admin page it opened, which is the error a
 * user reported on 2026-12-26.
 *
 * The choice is kept in a cookie, set only by the selector, and read only for an
 * account whose session says it is a platform administrator. A tenant user can
 * never reach a tenant this way: their tenant comes from their own session row
 * and the cookie is ignored for them.
 */

export const PLATFORM_ORG_COOKIE = 'cms_platform_org';

export interface PlatformOrganization {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly isActive: boolean;
}

/** Every organisation, for the selector. Platform administrators only. */
export async function listOrganizations(): Promise<PlatformOrganization[]> {
  return getDb()
    .select({
      id: organizations.id,
      name: organizations.name,
      slug: organizations.slug,
      isActive: organizations.isActive,
    })
    .from(organizations)
    .orderBy(asc(organizations.name));
}

/** Whether an organisation id is one that exists; the selector refuses anything else. */
export async function organizationExists(organizationId: string): Promise<boolean> {
  const rows = await getDb()
    .select({ id: organizations.id })
    .from(organizations)
    .where(and(eq(organizations.id, organizationId), eq(organizations.isActive, true)))
    .limit(1);
  return rows.length > 0;
}

/**
 * Gives a platform administrator the organisation they chose.
 *
 * A tenant user, and a platform administrator who has not chosen yet, come back
 * unchanged: the screens then show the selector instead of guessing a tenant.
 */
export async function applyPlatformScope(actor: SessionActor): Promise<SessionActor> {
  if (!actor.isPlatformAdmin || actor.tenantId) return actor;

  const store = await cookies();
  const chosen = store.get(PLATFORM_ORG_COOKIE)?.value;
  if (!chosen) return actor;
  if (!(await organizationExists(chosen))) return actor;

  return { ...actor, tenantId: chosen };
}
