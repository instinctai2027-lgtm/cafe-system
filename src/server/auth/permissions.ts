import type { AppError } from '@/server/errors';
import { errors } from '@/server/errors';

/**
 * Permission matrix.
 *
 * Permissions are enforced in the services, never only in the UI: a route
 * handler may be called by anyone holding a session, so the service is the only
 * place that can be trusted to say no.
 */

export type RoleCode = 'SUPER_ADMIN' | 'BRANCH_MANAGER' | 'CASHIER' | 'WAITER' | 'BARISTA';

export type Permission =
  | 'order:create'
  | 'order:read'
  | 'order:submit'
  | 'order:serve'
  | 'order:cancel'
  | 'order:pay'
  | 'order:discount'
  | 'order:refund'
  | 'order:void'
  | 'kitchen:read'
  | 'kitchen:update'
  | 'menu:read'
  | 'menu:manage'
  | 'inventory:read'
  | 'inventory:adjust'
  | 'shift:open'
  | 'shift:close'
  | 'report:read'
  | 'audit:read'
  | 'admin:manage'
  | 'platform:cross_tenant';

const BRANCH_OPERATIONS: readonly Permission[] = [
  'order:create',
  'order:read',
  'order:submit',
  'order:serve',
  'order:cancel',
  'order:pay',
  'order:discount',
  'order:refund',
  'kitchen:read',
  'kitchen:update',
  'menu:read',
  'inventory:read',
  'shift:open',
  'shift:close',
  'report:read',
];

export const ROLE_PERMISSIONS: Readonly<Record<RoleCode, readonly Permission[]>> = {
  SUPER_ADMIN: [
    ...BRANCH_OPERATIONS,
    'order:void',
    'menu:manage',
    'inventory:adjust',
    'audit:read',
    'admin:manage',
    'platform:cross_tenant',
  ],
  BRANCH_MANAGER: [
    ...BRANCH_OPERATIONS,
    'order:void',
    'menu:manage',
    'inventory:adjust',
    'audit:read',
    'admin:manage',
  ],
  CASHIER: [
    'order:create',
    'order:read',
    'order:submit',
    'order:serve',
    'order:pay',
    'order:discount',
    'order:refund',
    'order:cancel',
    'menu:read',
    'inventory:read',
    'shift:open',
    'shift:close',
    'report:read',
  ],
  // Waiters may cancel a draft or an order they just sent, but any cancellation
  // after submission needs a manager PIN (enforced by the state machine).
  WAITER: [
    'order:create',
    'order:read',
    'order:submit',
    'order:serve',
    'order:cancel',
    'menu:read',
    'kitchen:read',
  ],
  BARISTA: ['order:read', 'kitchen:read', 'kitchen:update', 'menu:read', 'inventory:read'],
};

export interface RoleAssignment {
  readonly code: RoleCode;
  /** NULL means "every branch this user is assigned to". */
  readonly branchId: string | null;
}

export function permissionsFor(roles: readonly RoleAssignment[]): Set<Permission> {
  const result = new Set<Permission>();
  for (const role of roles) {
    for (const permission of ROLE_PERMISSIONS[role.code] ?? []) {
      result.add(permission);
    }
  }
  return result;
}

/** Role applies to this branch when it is tenant-wide or pinned to the branch. */
function roleCoversBranch(role: RoleAssignment, branchId: string): boolean {
  return role.branchId === null || role.branchId === branchId;
}

export interface AuthorizableActor {
  readonly roles: readonly RoleAssignment[];
  readonly branchIds: readonly string[];
  /** Platform administrators are not branch-assigned; their access is audited. */
  readonly isPlatformAdmin?: boolean;
}

export function hasPermission(
  actor: AuthorizableActor,
  permission: Permission,
  branchId?: string,
): boolean {
  const applicable = branchId
    ? actor.roles.filter((role) => roleCoversBranch(role, branchId))
    : actor.roles;
  if (branchId && !actor.isPlatformAdmin && !actor.branchIds.includes(branchId)) return false;
  return applicable.some((role) => (ROLE_PERMISSIONS[role.code] ?? []).includes(permission));
}

export function requirePermission(
  actor: AuthorizableActor,
  permission: Permission,
  branchId?: string,
): void {
  if (!hasPermission(actor, permission, branchId)) {
    throw errors.forbidden(`Missing permission: ${permission}`, [
      { field: 'permission', message: permission },
    ]);
  }
}

export function assertPermissionError(error: unknown): AppError {
  return errors.forbidden(String(error));
}
