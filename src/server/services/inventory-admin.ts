import { and, desc, eq, gte, sql } from 'drizzle-orm';
import type { Database, Db } from '@/db';
import { inventoryItems, inventoryLedger, users } from '@/db/schema';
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
    /** A plain correction, or stock that left as wastage. */
    reason?: 'MANUAL_ADJUSTMENT' | 'WASTAGE';
    wasteKind?: 'WASTAGE' | 'HOSPITALITY' | 'STAFF';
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
      reason: params.reason ?? 'MANUAL_ADJUSTMENT',
      wasteKind: params.reason === 'WASTAGE' ? (params.wasteKind ?? 'WASTAGE') : null,
      actorUserId: params.actor.userId,
      note: params.note ?? null,
    });

    await writeAuditLog(tx, {
      tenantId,
      branchId: params.branchId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(','),
      action: params.reason === 'WASTAGE' ? 'inventory.wasted' : 'inventory.adjusted',
      entityType: 'inventory_item',
      entityId: params.inventoryItemId,
      after: { deltaMilli: params.deltaMilli, balanceAfterMilli: row.quantityMilli },
      metadata: { itemName: row.name, note: params.note ?? null, wasteKind: params.wasteKind ?? null },
    });

    return { inventoryItemId: params.inventoryItemId, quantityMilli: row.quantityMilli };
  });
}

export interface LedgerRowView {
  readonly id: string;
  readonly deltaMilli: number;
  readonly balanceAfterMilli: number;
  readonly reason: string;
  readonly note: string | null;
  readonly createdAt: string;
}

/**
 * The movement history of the stock.
 *
 * Every change to a quantity is a row here - a sale that consumed it, a delivery
 * that added it, a wastage somebody recorded - so a number on the stock screen can
 * always be traced back to the rows that produced it.
 */
export async function listInventoryLedger(
  db: Db,
  params: { actor: SessionActor; branchId: string; itemId?: string; limit?: number },
): Promise<LedgerRowView[]> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);
  assertCan(params.actor, 'inventory:read', params.branchId);

  const conditions = [eq(inventoryLedger.tenantId, tenantId), eq(inventoryLedger.branchId, params.branchId)];
  if (params.itemId) conditions.push(eq(inventoryLedger.inventoryItemId, params.itemId));

  const rows = await withReadRetry(() =>
    db
      .select()
      .from(inventoryLedger)
      .where(and(...conditions))
      .orderBy(desc(inventoryLedger.createdAt))
      .limit(Math.min(params.limit ?? 100, 300)),
  );

  return rows.map((row) => ({
    id: row.id,
    deltaMilli: row.deltaMilli,
    balanceAfterMilli: row.balanceAfterMilli,
    reason: row.reason,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
  }));
}

export interface WasteRowView {
  readonly id: string;
  readonly itemName: string;
  readonly unit: string;
  readonly quantityMilli: number;
  readonly kind: string;
  readonly note: string | null;
  readonly createdAt: string;
  readonly actorName: string | null;
}

/**
 * Stock that left without being sold, newest first.
 *
 * Three kinds, kept apart on purpose: spoilage is a cost of buying too much, a gift to
 * a guest is marketing, and a staff drink is a benefit. Adding them together hides
 * which of the three is actually eating the margin.
 */
export async function listWaste(
  db: Db,
  params: { actor: SessionActor; branchId: string; from: Date; limit?: number },
): Promise<WasteRowView[]> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);

  const rows = await db
    .select({
      id: inventoryLedger.id,
      itemName: inventoryItems.name,
      unit: inventoryItems.unit,
      quantityMilli: inventoryLedger.deltaMilli,
      kind: inventoryLedger.wasteKind,
      note: inventoryLedger.note,
      createdAt: inventoryLedger.createdAt,
      actorName: users.fullName,
    })
    .from(inventoryLedger)
    .innerJoin(inventoryItems, eq(inventoryItems.id, inventoryLedger.inventoryItemId))
    .leftJoin(users, eq(users.id, inventoryLedger.actorUserId))
    .where(
      and(
        eq(inventoryLedger.tenantId, tenantId),
        eq(inventoryLedger.branchId, params.branchId),
        eq(inventoryLedger.reason, 'WASTAGE'),
        gte(inventoryLedger.createdAt, params.from),
      ),
    )
    .orderBy(desc(inventoryLedger.createdAt))
    .limit(Math.min(params.limit ?? 100, 300));

  return rows.map((row) => ({
    id: row.id,
    itemName: row.itemName,
    unit: row.unit,
    quantityMilli: Math.abs(row.quantityMilli),
    kind: row.kind ?? 'WASTAGE',
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    actorName: row.actorName ?? null,
  }));
}
