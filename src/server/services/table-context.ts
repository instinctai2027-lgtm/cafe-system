import { and, eq } from 'drizzle-orm';
import type { Db } from '@/db';
import { branches, diningTables, organizations } from '@/db/schema';
import { AppError, errors } from '@/server/errors';
import type { BranchContext } from './menu-context';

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

export async function resolveBranchByKioskToken(db: Db, token: string): Promise<BranchContext> {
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
    .where(eq(branches.kioskToken, token))
    .limit(1);

  const row = rows[0];
  if (!row || !row.isActive || !row.organizationActive) {
    throw errors.notFound('This kiosk link is no longer active.');
  }
  return row;
}
