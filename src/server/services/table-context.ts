import { and, eq } from 'drizzle-orm';
import type { Db } from '@/db';
import { branches, diningTables, organizations, userBranches, users } from '@/db/schema';
import { AppError, errors } from '@/server/errors';
import type { BranchContext } from './menu-context';
import { resolveKioskByToken } from './kiosk-devices';

/**
 * Public ordering context.
 *
 * A QR token is opaque and unguessable; the server resolves it to exactly one
 * table in one branch. The customer's request never carries a branch id or a
 * table id that could be swapped for another, which is what prevents ordering
 * onto someone else's table - or into someone else's restaurant.
 */

export interface TableContext {
  readonly tableId: string;
  readonly tableNumber: string;
  readonly branch: BranchContext;
}

export async function resolveTableByQrToken(db: Db, token: string): Promise<TableContext> {
  const rows = await db
    .select({
      tableId: diningTables.id,
      tableNumber: diningTables.tableNumber,
      tableActive: diningTables.isActive,
      branchId: branches.id,
      tenantId: branches.tenantId,
      branchName: branches.name,
      currency: branches.currency,
      timezone: branches.timezone,
      taxRateBp: branches.taxRateBp,
      serviceChargeBp: branches.serviceChargeBp,
      branchActive: branches.isActive,
      organizationActive: organizations.isActive,
    })
    .from(diningTables)
    .innerJoin(branches, and(eq(branches.id, diningTables.branchId), eq(branches.tenantId, diningTables.tenantId)))
    .innerJoin(organizations, eq(organizations.id, branches.tenantId))
    .where(eq(diningTables.qrToken, token))
    .limit(1);

  const row = rows[0];
  if (!row || !row.tableActive || !row.branchActive || !row.organizationActive) {
    throw new AppError('TABLE_TOKEN_INVALID', 'This table code is not valid. Ask a member of staff for help.');
  }

  return {
    tableId: row.tableId,
    tableNumber: row.tableNumber,
    branch: {
      id: row.branchId,
      tenantId: row.tenantId,
      name: row.branchName,
      currency: row.currency,
      timezone: row.timezone,
      taxRateBp: row.taxRateBp,
      serviceChargeBp: row.serviceChargeBp,
      isActive: row.branchActive,
      organizationActive: row.organizationActive,
    },
  };
}

/**
 * The branch a kiosk may order for, from the credential on that device.
 *
 * A kiosk is a device, not a code for the whole branch: the credential belongs to
 * one row in kiosk_devices, and a revoked or expired row stops resolving here on
 * the next request. The branch-level shared code is no longer accepted for
 * ordering at all - that is the point of the change - so the only thing that
 * resolves is a real device.
 */
export async function resolveBranchByKioskToken(
  db: Db,
  token: string,
): Promise<BranchContext & { deviceId: string }> {
  const device = await resolveKioskByToken(db, token);
  if (!device) throw errors.notFound('This kiosk link is no longer active.');

  const rows = await db
    .select({
      id: branches.id,
      tenantId: branches.tenantId,
      name: branches.name,
      currency: branches.currency,
      timezone: branches.timezone,
      taxRateBp: branches.taxRateBp,
      serviceChargeBp: branches.serviceChargeBp,
      isActive: branches.isActive,
      organizationActive: organizations.isActive,
    })
    .from(branches)
    .innerJoin(organizations, eq(organizations.id, branches.tenantId))
    .where(and(eq(branches.id, device.branchId), eq(branches.tenantId, device.tenantId)))
    .limit(1);

  const row = rows[0];
  if (!row || !row.isActive || !row.organizationActive) {
    throw errors.notFound('This kiosk link is no longer active.');
  }
  return { ...row, deviceId: device.deviceId };
}

export interface DisplayScreenContext {
  readonly userId: string;
  readonly branchId: string;
  readonly tenantId: string;
  readonly cashierName: string;
  readonly branchName: string;
}

/**
 * The cashier a display screen belongs to, from the token in its link.
 *
 * One screen per cashier: the token names a person, and the person names their
 * branch. A disabled account stops resolving, so a screen left signed in at a
 * counter goes dark the moment the employee is switched off.
 */
export async function resolveDisplayByToken(
  db: Db,
  token: string,
): Promise<DisplayScreenContext | null> {
  const rows = await db
    .select({
      userId: users.id,
      fullName: users.fullName,
      tenantId: users.tenantId,
      isActive: users.isActive,
      branchId: userBranches.branchId,
      branchName: branches.name,
      branchActive: branches.isActive,
    })
    .from(users)
    .innerJoin(userBranches, eq(userBranches.userId, users.id))
    .innerJoin(branches, eq(branches.id, userBranches.branchId))
    .where(and(eq(users.displayToken, token), eq(users.isActive, true)))
    .limit(1);

  const row = rows[0];
  if (!row || !row.branchActive || !row.tenantId) return null;
  return {
    userId: row.userId,
    branchId: row.branchId,
    tenantId: row.tenantId,
    cashierName: row.fullName,
    branchName: row.branchName,
  };
}
