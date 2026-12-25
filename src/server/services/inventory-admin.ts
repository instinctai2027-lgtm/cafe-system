import { and, eq, sql } from 'drizzle-orm';
import type { Database, Db } from '@/db';
import { inventoryItems, inventoryLedger } from '@/db/schema';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import { writeAuditLog } from './audit';
import { withReadRetry } from '@/db/retry';

export interface InventoryRow {
  readonly id: string;
  readonly name: string;
  readonly sku: string;
  readonly unit: string;
  readonly quantityMilli: number;
  readonly lowStockThresholdMilli: number;
  readonly isLow: boolean;
}

export async function listInventory(
  db: Db,
  params: { tenantId: string; branchId: string },
): Promise<InventoryRow[]> {
  return withReadRetry(() => loadInventory(db, params));
}

async function loadInventory(
  db: Db,
  params: { tenantId: string; branchId: string },
): Promise<InventoryRow[]> {
  const rows = await db
    .select({
      id: inventoryItems.id,
      name: inventoryItems.name,
      sku: inventoryItems.sku,
      unit: inventoryItems.unit,
      quantityMilli: inventoryItems.quantityMilli,
      lowStockThresholdMilli: inventoryItems.lowStockThresholdMilli,
    })
    .from(inventoryItems)
    .where(
      and(
        eq(inventoryItems.tenantId, params.tenantId),
        eq(inventoryItems.branchId, params.branchId),
        eq(inventoryItems.isActive, true),
      ),
    )
    .orderBy(inventoryItems.name);
  return rows.map((row) => ({
    ...row,
    isLow: row.lowStockThresholdMilli > 0 && row.quantityMilli <= row.lowStockThresholdMilli,
  }));
}

/**
 * Manual adjustment. Positive adds stock, negative removes it; the result can
 * never go below zero, and the movement is appended to the ledger with the
 * actor who made it.
 */
export async function adjustStock(
  db: Database,
  params: {
    actor: SessionActor;
    branchId: string;
    inventoryItemId: string;
    deltaMilli: number;
    note?: string;
  },
): Promise<{ inventoryItemId: string; quantityMilli: number }> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);
  assertCan(params.actor, 'inventory:adjust', params.branchId);

  if (!Number.isInteger(params.deltaMilli) || params.deltaMilli === 0) {
    throw errors.validation('Send a non-zero whole number of thousandths.', [
      { field: 'deltaMilli', message: 'Invalid adjustment' },
    ]);
  }

  return db.transaction(async (tx) => {
    const updated = await tx
      .update(inventoryItems)
      .set({
        quantityMilli: sql`${inventoryItems.quantityMilli} + ${params.deltaMilli}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(inventoryItems.id, params.inventoryItemId),
          eq(inventoryItems.tenantId, tenantId),
          eq(inventoryItems.branchId, params.branchId),
          sql`${inventoryItems.quantityMilli} + ${params.deltaMilli} >= 0`,
        ),
      )
      .returning({ quantityMilli: inventoryItems.quantityMilli, name: inventoryItems.name });

    const row = updated[0];
    if (!row) {
      throw errors.insufficientStock('That adjustment would take the stock below zero.', [
        { field: 'deltaMilli', message: 'Insufficient stock for adjustment' },
      ]);
    }

    await tx.insert(inventoryLedger).values({
      tenantId,
      branchId: params.branchId,
      inventoryItemId: params.inventoryItemId,
      deltaMilli: params.deltaMilli,
      balanceAfterMilli: row.quantityMilli,
      reason: 'MANUAL_ADJUSTMENT',
      actorUserId: params.actor.userId,
      note: params.note ?? null,
    });

    await writeAuditLog(tx, {
      tenantId,
      branchId: params.branchId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(','),
      action: 'inventory.adjusted',
      entityType: 'inventory_item',
      entityId: params.inventoryItemId,
      after: { deltaMilli: params.deltaMilli, balanceAfterMilli: row.quantityMilli },
      metadata: { itemName: row.name, note: params.note ?? null },
    });

    return { inventoryItemId: params.inventoryItemId, quantityMilli: row.quantityMilli };
  });
}
