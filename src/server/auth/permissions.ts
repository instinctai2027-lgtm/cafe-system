import type { AppError } from '@/server/errors';
import { errors } from '@/server/errors';

/**
 * Permission matrix.
 *
 * Permissions are enforced in the services, never only in the UI: a route
 * handler may be called by anyone holding a session, so the service is the only
 * place that can be trusted to say no.
 */

export type RoleCode = 'SUPER_ADMIN' | 'OWNER' | 'BRANCH_MANAGER' | 'CASHIER' | 'WAITER' | 'BARISTA';

export type Permission =
  | 'order:create'
  | 'order:read'
  | 'order:submit'
  /** Changing the items of an order that is already sent, without a PIN. */
  | 'order:edit'
  | 'order:serve'
  | 'order:cancel'
  | 'order:pay'
  | 'order:discount'
  | 'order:refund'
  | 'order:void'
  | 'customer:read'
  | 'customer:create'
  | 'customer:link'
  | 'kitchen:read'
  | 'kitchen:update'
  | 'menu:read'
  | 'menu:manage'
  | 'inventory:read'
  | 'inventory:adjust'
  /** Recording money spent, and reading the profitability report that uses it. */
  | 'expense:read'
  | 'expense:manage'
  | 'shift:open'
  | 'shift:close'
  | 'report:read'
  | 'audit:read'
  | 'admin:manage'
  /** Changing a branch's tax or service-charge rate: owner and platform admin only. */
  | 'branch:rates'
  | 'platform:cross_tenant';

const BRANCH_OPERATIONS: readonly Permission[] = [
  'customer:read',
  'order:create',
  'order:edit',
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
    'expense:read',
    'expense:manage',
    'audit:read',
    'admin:manage',
    'branch:rates',
    'platform:cross_tenant',
  ],
  /**
   * A cafe owner. Everything an owner does inside their own organisation, and
   * deliberately nothing outside it: no `platform:cross_tenant`. A partnership
   * has several of these, all equal.
   */
  OWNER: [
    ...BRANCH_OPERATIONS,
    'customer:create',
    'customer:link',
    'order:void',
    'menu:manage',
    'inventory:adjust',
    'expense:read',
    'expense:manage',
    'audit:read',
    'admin:manage',
    'branch:rates',
  ],
  BRANCH_MANAGER: [
    ...BRANCH_OPERATIONS,
    'order:void',
    'menu:manage',
    'inventory:adjust',
    'expense:read',
    'expense:manage',
    'audit:read',
    'admin:manage',
    'customer:create',
    'customer:link',
    ],
  /**
   * The till, and nothing else: take the order, take the money, close the shift.
   * A cashier does not read the reports, does not see the floor, and does not
   * touch stock - those are other people's jobs, and the menu keeps them apart.
   */
  CASHIER: [
    'customer:read',
    'order:create',
    'order:edit',
    'order:read',
    'order:submit',
    'order:pay',
    'order:discount',
    'order:refund',
    'order:cancel',
    'menu:read',
    'shift:open',
    'shift:close',
    'customer:create',
    'customer:link',
    ],
  // Waiters may cancel a draft or an order they just sent, but any cancellation
  // after submission needs a manager PIN (enforced by the state machine).
  // The floor: take orders at the table and serve them. A waiter does not open
  // the kitchen board or the till.
  WAITER: [
    'customer:read',
    'order:create',
    'order:edit',
    'order:read',
    'order:submit',
    'order:serve',
    'order:cancel',
    'menu:read',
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
  /**
   * A role that is not pinned to a branch is a tenant-wide role: an owner or a
   * tenant administrator sees every branch of their own organisation without
   * needing a row in `user_branches` for each one. Requiring that row is what
   * told an owner "you are not assigned to this branch" on their own branch.
   * A branch-pinned role still needs the assignment.
   */
  const coveredByTenantWideRole = actor.roles.some((role) => role.branchId === null);
  if (branchId && !actor.isPlatformAdmin && !actor.branchIds.includes(branchId) && !coveredByTenantWideRole) {
    return false;
  }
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
