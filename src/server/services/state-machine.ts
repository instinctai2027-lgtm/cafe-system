import type { OrderStatus } from '@/lib/orders/types';
import type { Permission, RoleAssignment } from '@/server/auth/permissions';
import { hasPermission } from '@/server/auth/permissions';
import { errors } from '@/server/errors';

/**
 * Order state machine.
 *
 * One table drives everything: which transitions exist, who may perform them,
 * whether a manager PIN is required, and whether stock has to be returned.
 * Nothing else in the system may set `orders.status`; a generic update endpoint
 * would make every guarantee below optional.
 */

export interface TransitionRule {
  readonly from: OrderStatus;
  readonly to: OrderStatus;
  readonly permission: Permission;
  readonly requiresManagerApproval?: boolean;
  /** Return the stock the order consumed, as compensating ledger entries. */
  readonly restock?: boolean;
  /** Human description used in errors and the audit log. */
  readonly label: string;
}

export const ORDER_TRANSITIONS: readonly TransitionRule[] = [
  { from: 'DRAFT', to: 'SUBMITTED', permission: 'order:submit', label: 'Submit to kitchen' },
  { from: 'DRAFT', to: 'CANCELLED', permission: 'order:cancel', label: 'Cancel draft' },
  { from: 'SUBMITTED', to: 'IN_PREP', permission: 'kitchen:update', label: 'Start preparation' },
  {
    from: 'SUBMITTED',
    to: 'CANCELLED',
    permission: 'order:cancel',
    requiresManagerApproval: true,
    restock: true,
    label: 'Cancel submitted order',
  },
  { from: 'IN_PREP', to: 'READY', permission: 'kitchen:update', label: 'Mark ready' },
  {
    from: 'IN_PREP',
    to: 'CANCELLED',
    permission: 'order:cancel',
    requiresManagerApproval: true,
    restock: true,
    label: 'Cancel order in preparation',
  },
  { from: 'READY', to: 'SERVED', permission: 'order:serve', label: 'Mark served' },
  {
    from: 'READY',
    to: 'CANCELLED',
    permission: 'order:cancel',
    requiresManagerApproval: true,
    restock: true,
    label: 'Cancel ready order',
  },
  { from: 'SERVED', to: 'PAID', permission: 'order:pay', label: 'Settle order' },
  /**
   * A customer who pays before the coffee is ready still has to be handed the
   * order: prepaid, then collected. The branch may require the receipt to be
   * scanned for this step, which is what makes the paper the proof of handover.
   */
  { from: 'PAID', to: 'SERVED', permission: 'order:serve', label: 'Hand over' },
  {
    from: 'PAID',
    to: 'VOID',
    permission: 'order:void',
    requiresManagerApproval: true,
    restock: true,
    label: 'Void paid order',
  },
];

export function findTransition(from: OrderStatus, to: OrderStatus): TransitionRule | undefined {
  return ORDER_TRANSITIONS.find((rule) => rule.from === from && rule.to === to);
}

export function allowedTransitions(
  from: OrderStatus,
  roles: readonly RoleAssignment[],
  branchId: string,
): OrderStatus[] {
  return ORDER_TRANSITIONS.filter(
    (rule) => rule.from === from && hasPermission({ roles, branchIds: [branchId] }, rule.permission, branchId),
  ).map((rule) => rule.to);
}

export function requireTransition(from: OrderStatus, to: OrderStatus): TransitionRule {
  const rule = findTransition(from, to);
  if (!rule) {
    throw errors.invalidTransition(`An order in ${from} cannot move to ${to}.`, [
      {
        field: 'to',
        message: 'Transition not allowed',
        from,
        to,
        allowed: ORDER_TRANSITIONS.filter((candidate) => candidate.from === from).map((candidate) => candidate.to),
      },
    ]);
  }
  return rule;
}

export const TERMINAL_STATUSES: readonly OrderStatus[] = ['PAID', 'CANCELLED', 'VOID'];
