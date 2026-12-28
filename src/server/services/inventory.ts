import { and, eq, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { inventoryItems, inventoryLedger } from '@/db/schema';
import type { LedgerReason } from '@/lib/orders/types';
import { errors } from '@/server/errors';
import { enqueueOutboxEvent } from './outbox';

/**
 * Stock movements.
 *
 * Deduction is a single conditional statement:
 *
 *   UPDATE inventory_items SET quantity_milli = quantity_milli - $need
 *    WHERE id = $id AND tenant_id = $t AND branch_id = $b AND quantity_milli >= $need
 *   RETURNING quantity_milli, ...
 *
 * Postgres takes a row lock for the update, re-evaluates the WHERE clause
 * against the latest committed row, and returns zero rows if the stock is not
 * there. Two concurrent orders therefore cannot both take the last 100 g of
 * coffee: the second one blocks, then sees the reduced balance and fails. The
 * database check constraint `quantity_milli >= 0` is the backstop.
 *
 * Every movement also appends a ledger row in the same transaction, so the
 * balance and its history always agree.
 */

export interface StockContext {
  readonly tenantId: string;
  readonly branchId: string;
  readonly orderId?: string | null;
  readonly actorUserId?: string | null;
}

export type StockRequirements = Map<string, number>;

export function addRequirement(requirements: StockRequirements, inventoryItemId: string, quantityMilli: number): void {
  if (!Number.isInteger(quantityMilli) || quantityMilli <= 0) {
    throw new Error(`Invalid stock requirement ${quantityMilli} for ${inventoryItemId}`);
  }
  requirements.set(inventoryItemId, (requirements.get(inventoryItemId) ?? 0) + quantityMilli);
}

export interface DeductedItem {
  readonly inventoryItemId: string;
  readonly name: string;
  readonly unit: string;
  readonly quantityMilli: number;
  readonly balanceAfterMilli: number;
}

/**
 * The row this branch actually stocks for a recipe line.
 *
 * The exact id first (the common case), then the same ingredient name inside the
 * branch. Returns the original id when neither exists, so the caller's error
 * still names the ingredient the recipe asked for.
 */
async function resolveBranchItem(
  db: Db,
  ctx: { tenantId: string; branchId: string },
  inventoryItemId: string,
): Promise<string> {
  const exact = await db
    .select({ id: inventoryItems.id })
    .from(inventoryItems)
    .where(
      and(
        eq(inventoryItems.id, inventoryItemId),
        eq(inventoryItems.tenantId, ctx.tenantId),
        eq(inventoryItems.branchId, ctx.branchId),
      ),
    )
    .limit(1);
  if (exact[0]) return exact[0].id;

  const ingredient = await db
    .select({ name: inventoryItems.name })
    .from(inventoryItems)
    .where(and(eq(inventoryItems.id, inventoryItemId), eq(inventoryItems.tenantId, ctx.tenantId)))
    .limit(1);
  if (!ingredient[0]) return inventoryItemId;

  const sameName = await db
    .select({ id: inventoryItems.id })
    .from(inventoryItems)
    .where(
      and(
        eq(inventoryItems.tenantId, ctx.tenantId),
        eq(inventoryItems.branchId, ctx.branchId),
        sql`lower(${inventoryItems.name}) = lower(${ingredient[0].name})`,
      ),
    )
    .limit(1);
  return sameName[0]?.id ?? inventoryItemId;
}

export async function deductStock(
  db: Db,
  ctx: StockContext,
  requirements: StockRequirements,
  options: { note?: string } = {},
): Promise<DeductedItem[]> {
  const deducted: DeductedItem[] = [];

  for (const [requirementId, needed] of requirements) {
    // A recipe names one ingredient row, and that row belongs to one branch. A
    // second branch stocks the same ingredient under its own row, so the match is
    // by name inside the branch when the exact id is not stocked there - without
    // this, a product could only ever be sold at the branch whose row the recipe
    // happens to point at.
    const inventoryItemId = await resolveBranchItem(db, ctx, requirementId);

    const updated = await db
      .update(inventoryItems)
      .set({
        quantityMilli: sql`${inventoryItems.quantityMilli} - ${needed}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(inventoryItems.id, inventoryItemId),
          eq(inventoryItems.tenantId, ctx.tenantId),
          eq(inventoryItems.branchId, ctx.branchId),
          sql`${inventoryItems.quantityMilli} >= ${needed}`,
        ),
      )
      .returning({
        quantityMilli: inventoryItems.quantityMilli,
        name: inventoryItems.name,
        unit: inventoryItems.unit,
        thresholdMilli: inventoryItems.lowStockThresholdMilli,
      });

    const row = updated[0];
    if (!row) {
      const current = await db
        .select({
          name: inventoryItems.name,
          unit: inventoryItems.unit,
          quantityMilli: inventoryItems.quantityMilli,
        })
        .from(inventoryItems)
        .where(
          and(
            eq(inventoryItems.id, inventoryItemId),
            eq(inventoryItems.tenantId, ctx.tenantId),
            eq(inventoryItems.branchId, ctx.branchId),
          ),
        )
        .limit(1);
      const existing = current[0];
      throw errors.insufficientStock(
        existing
          ? `Not enough ${existing.name} to make this order.`
          : 'An ingredient in this order is not stocked at this branch.',
        [
          {
            field: 'items',
            message: existing ? 'Insufficient ingredient' : 'Ingredient missing at branch',
            inventoryItemId,
            ingredient: existing?.name ?? null,
            unit: existing?.unit ?? null,
            requiredMilli: needed,
            availableMilli: existing?.quantityMilli ?? 0,
          },
        ],
      );
    }

    await db.insert(inventoryLedger).values({
      tenantId: ctx.tenantId,
      branchId: ctx.branchId,
      inventoryItemId,
      deltaMilli: -needed,
      balanceAfterMilli: row.quantityMilli,
      reason: 'ORDER_DEDUCTION',
      orderId: ctx.orderId ?? null,
      actorUserId: ctx.actorUserId ?? null,
      note: options.note ?? null,
    });

    deducted.push({
      inventoryItemId,
      name: row.name,
      unit: row.unit,
      quantityMilli: needed,
      balanceAfterMilli: row.quantityMilli,
    });

    if (row.thresholdMilli > 0 && row.quantityMilli <= row.thresholdMilli) {
      await enqueueOutboxEvent(db, {
        tenantId: ctx.tenantId,
        branchId: ctx.branchId,
        type: 'inventory.low_stock',
        dedupeKey: `inventory.low_stock:${inventoryItemId}:${row.quantityMilli}`,
        payload: {
          inventoryItemId,
          name: row.name,
          unit: row.unit,
          balanceMilli: row.quantityMilli,
          thresholdMilli: row.thresholdMilli,
        },
      });
    }
  }

  return deducted;
}

export async function restockStock(
  db: Db,
  ctx: StockContext,
  requirements: StockRequirements,
  reason: LedgerReason,
  note?: string,
): Promise<void> {
  for (const [inventoryItemId, amount] of requirements) {
    const updated = await db
      .update(inventoryItems)
      .set({
        quantityMilli: sql`${inventoryItems.quantityMilli} + ${amount}`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(inventoryItems.id, inventoryItemId),
          eq(inventoryItems.tenantId, ctx.tenantId),
          eq(inventoryItems.branchId, ctx.branchId),
        ),
      )
      .returning({ quantityMilli: inventoryItems.quantityMilli });

    const row = updated[0];
    if (!row) {
      throw errors.internal('Failed to return stock: the ingredient no longer exists.');
    }

    await db.insert(inventoryLedger).values({
      tenantId: ctx.tenantId,
      branchId: ctx.branchId,
      inventoryItemId,
      deltaMilli: amount,
      balanceAfterMilli: row.quantityMilli,
      reason,
      orderId: ctx.orderId ?? null,
      actorUserId: ctx.actorUserId ?? null,
      note: note ?? null,
    });
  }
}
