import type { Database } from '@/db';
import { errors } from '@/server/errors';
import {
  readSessionToken,
  resolveSession,
  type SessionActor,
} from './session';
import { applyPlatformScope } from './platform-scope';
import { hasPermission, requirePermission, type Permission } from './permissions';

/**
 * Turning a request into an actor, and answering the two questions every
 * service asks: "which tenant?" and "may they touch this branch?".
 */

export async function resolveActorFromRequest(
  db: Database,
  request: Request,
): Promise<SessionActor | null> {
  const token = readSessionToken(request.headers.get('cookie'));
  if (!token) return null;
  return resolveSession(db, token);
}

export async function requireActorFromRequest(
  db: Database,
  request: Request,
): Promise<SessionActor> {
  const actor = await resolveActorFromRequest(db, request);
  if (!actor) throw errors.unauthenticated();
  return applyPlatformScope(actor);
}

/**
 * Tenant resolution.
 *
 * A tenant user can only ever act inside their own tenant: the id on the
 * request is compared, never trusted. A platform administrator has no tenant of
 * their own, so they must name one explicitly, and the service records that
 * access in the audit log.
 */
export function resolveTenantScope(actor: SessionActor, requestedTenantId: string | null): string {
  if (actor.tenantId) {
    if (requestedTenantId && requestedTenantId !== actor.tenantId) {
      throw errors.tenantForbidden();
    }
    return actor.tenantId;
  }
  if (!actor.isPlatformAdmin) {
    throw errors.forbidden('This account has no organization and is not a platform administrator.');
  }
  if (!requestedTenantId) {
    throw errors.validation('A platform administrator must specify the organization to act on.', [
      { field: 'tenantId', message: 'tenantId is required for platform administrators' },
    ]);
  }
  return requestedTenantId;
}

/**
 * Branch access.
 *
 * A branch-pinned user has to be assigned to the branch. A tenant-wide role - an
 * owner, or a tenant administrator, which is a role with no branch id - covers
 * every branch of its own organisation without a `user_branches` row per branch.
 * Without that, an owner is told they are not assigned to a branch of their own
 * cafe, which is exactly what happened on the live organisation.
 */
export function assertBranchAccess(actor: SessionActor, tenantId: string, branchId: string): void {
  if (actor.isPlatformAdmin) return;
  if (actor.tenantId !== tenantId) throw errors.tenantForbidden();
  const tenantWide = actor.roles.some((role) => role.branchId === null);
  if (!tenantWide && !actor.branchIds.includes(branchId)) throw errors.branchForbidden();
}

export function assertCan(
  actor: SessionActor,
  permission: Permission,
  branchId?: string,
): void {
  requirePermission(actor, permission, branchId);
}

export function can(actor: SessionActor, permission: Permission, branchId?: string): boolean {
  return hasPermission(actor, permission, branchId);
}
