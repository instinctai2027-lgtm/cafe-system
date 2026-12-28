import { and, desc, eq, sql } from "drizzle-orm";
import type { Database, Db } from "@/db";
import {
  inventoryItems,
  inventoryLedger,
  stocktakeLines,
  stocktakes,
} from "@/db/schema";
import {
  assertBranchAccess,
  assertCan,
  resolveTenantScope,
} from "@/server/auth/actor";
import type { SessionActor } from "@/server/auth/session";
import { errors } from "@/server/errors";
import { writeAuditLog } from "./audit";

/**
 * The stock count.
 *
 * Counting is the only way to find out whether the books agree with the shelf. The
 * count starts by writing down what the books say, so the comparison cannot be changed
 * afterwards by a sale that happened in between; the difference is then settled through
 * the same ledger every other stock change uses, with the count as the reason.
 */
export interface StocktakeLineView {
  readonly id: string;
  readonly inventoryItemId: string;
  readonly name: string;
  readonly unit: string;
  readonly expectedMilli: number;
  readonly countedMilli: number | null;
}

export interface StocktakeView {
  readonly id: string;
  readonly status: string;
  readonly note: string | null;
  readonly createdAt: string;
  readonly closedAt: string | null;
  readonly lines: StocktakeLineView[];
}

async function loadLines(
  db: Db,
  tenantId: string,
  stocktakeId: string,
): Promise<StocktakeLineView[]> {
  const rows = await db
    .select({
      id: stocktakeLines.id,
      inventoryItemId: stocktakeLines.inventoryItemId,
      name: inventoryItems.name,
      unit: inventoryItems.unit,
      expectedMilli: stocktakeLines.expectedMilli,
      countedMilli: stocktakeLines.countedMilli,
    })
    .from(stocktakeLines)
    .innerJoin(
      inventoryItems,
      eq(inventoryItems.id, stocktakeLines.inventoryItemId),
    )
    .where(
      and(
        eq(stocktakeLines.tenantId, tenantId),
        eq(stocktakeLines.stocktakeId, stocktakeId),
      ),
    )
    .orderBy(inventoryItems.name);
  return rows;
}

export async function getStocktake(
  db: Db,
  params: { actor: SessionActor; branchId: string; stocktakeId?: string },
): Promise<StocktakeView | null> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);
  assertCan(params.actor, "inventory:read", params.branchId);

  const where = params.stocktakeId
    ? and(
        eq(stocktakes.tenantId, tenantId),
        eq(stocktakes.id, params.stocktakeId),
      )
    : and(
        eq(stocktakes.tenantId, tenantId),
        eq(stocktakes.branchId, params.branchId),
        eq(stocktakes.status, "OPEN"),
      );

  const rows = await db
    .select()
    .from(stocktakes)
    .where(where)
    .orderBy(desc(stocktakes.createdAt))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    status: row.status,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    closedAt: row.closedAt ? row.closedAt.toISOString() : null,
    lines: await loadLines(db, tenantId, row.id),
  };
}

export async function listStocktakes(
  db: Db,
  params: { actor: SessionActor; branchId: string; limit?: number },
): Promise<
  {
    id: string;
    status: string;
    createdAt: string;
    closedAt: string | null;
    counted: number;
    differences: number;
  }[]
> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);
  assertCan(params.actor, "inventory:read", params.branchId);

  const rows = await db
    .select({
      id: stocktakes.id,
      status: stocktakes.status,
      createdAt: stocktakes.createdAt,
      closedAt: stocktakes.closedAt,
      counted: sql<number>`count(${stocktakeLines.countedMilli})::int`,
      differences: sql<number>`count(case when ${stocktakeLines.countedMilli} is not null and ${stocktakeLines.countedMilli} <> ${stocktakeLines.expectedMilli} then 1 end)::int`,
    })
    .from(stocktakes)
    .leftJoin(stocktakeLines, eq(stocktakeLines.stocktakeId, stocktakes.id))
    .where(
      and(
        eq(stocktakes.tenantId, tenantId),
        eq(stocktakes.branchId, params.branchId),
      ),
    )
    .groupBy(
      stocktakes.id,
      stocktakes.status,
      stocktakes.createdAt,
      stocktakes.closedAt,
    )
    .orderBy(desc(stocktakes.createdAt))
    .limit(params.limit ?? 12);

  return rows.map((row) => ({
    ...row,
    createdAt: row.createdAt.toISOString(),
    closedAt: row.closedAt ? row.closedAt.toISOString() : null,
  }));
}

export async function startStocktake(
  db: Database,
  params: { actor: SessionActor; branchId: string; note?: string },
): Promise<{ id: string }> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);
  assertCan(params.actor, "inventory:adjust", params.branchId);

  const open = await db
    .select({ id: stocktakes.id })
    .from(stocktakes)
    .where(
      and(
        eq(stocktakes.tenantId, tenantId),
        eq(stocktakes.branchId, params.branchId),
        eq(stocktakes.status, "OPEN"),
      ),
    )
    .limit(1);
  if (open[0]) {
    throw errors.conflict(
      "A count is already open for this branch. Finish it first.",
      undefined,
      "يوجد جرد مفتوح لهذا الفرع بالفعل. أكمله أولًا.",
    );
  }

  return db.transaction(async (tx) => {
    const created = await tx
      .insert(stocktakes)
      .values({
        tenantId,
        branchId: params.branchId,
        note: params.note?.trim() || null,
        createdByUserId: params.actor.userId,
      })
      .returning({ id: stocktakes.id });
    const stocktake = created[0];
    if (!stocktake) throw errors.conflict("The count was not started.");

    const items = await tx
      .select({
        id: inventoryItems.id,
        quantityMilli: inventoryItems.quantityMilli,
      })
      .from(inventoryItems)
      .where(
        and(
          eq(inventoryItems.tenantId, tenantId),
          eq(inventoryItems.branchId, params.branchId),
          eq(inventoryItems.isActive, true),
        ),
      );

    if (items.length) {
      await tx.insert(stocktakeLines).values(
        items.map((item) => ({
          tenantId,
          stocktakeId: stocktake.id,
          inventoryItemId: item.id,
          expectedMilli: item.quantityMilli,
        })),
      );
    }
    return { id: stocktake.id };
  });
}

export async function saveCounts(
  db: Db,
  params: {
    actor: SessionActor;
    branchId: string;
    stocktakeId: string;
    counts: readonly { inventoryItemId: string; countedMilli: number | null }[];
  },
): Promise<{ saved: number }> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);
  assertCan(params.actor, "inventory:adjust", params.branchId);

  const open = await db
    .select({ id: stocktakes.id })
    .from(stocktakes)
    .where(
      and(
        eq(stocktakes.tenantId, tenantId),
        eq(stocktakes.id, params.stocktakeId),
        eq(stocktakes.status, "OPEN"),
      ),
    )
    .limit(1);
  if (!open[0]) {
    throw errors.conflict(
      "That count is closed.",
      undefined,
      "هذا الجرد مقفول بالفعل.",
    );
  }

  let saved = 0;
  for (const count of params.counts) {
    if (
      count.countedMilli !== null &&
      (!Number.isInteger(count.countedMilli) || count.countedMilli < 0)
    ) {
      throw errors.validation("A count cannot be negative.", [
        { field: "countedMilli", message: "Invalid count" },
      ]);
    }
    await db
      .update(stocktakeLines)
      .set({ countedMilli: count.countedMilli })
      .where(
        and(
          eq(stocktakeLines.tenantId, tenantId),
          eq(stocktakeLines.stocktakeId, params.stocktakeId),
          eq(stocktakeLines.inventoryItemId, count.inventoryItemId),
        ),
      );
    saved += 1;
  }
  return { saved };
}

/**
 * Closing a count settles it.
 *
 * Only lines somebody actually counted move the stock: an item left blank means "not
 * counted", not "zero", and treating the two the same would wipe out the shelf every
 * time a count was closed early.
 */
export async function closeStocktake(
  db: Database,
  params: {
    actor: SessionActor;
    branchId: string;
    stocktakeId: string;
    note?: string;
  },
): Promise<{ adjusted: number; differences: number }> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);
  assertCan(params.actor, "inventory:adjust", params.branchId);

  return db.transaction(async (tx) => {
    const header = await tx
      .select({
        id: stocktakes.id,
        status: stocktakes.status,
        note: stocktakes.note,
      })
      .from(stocktakes)
      .where(
        and(
          eq(stocktakes.tenantId, tenantId),
          eq(stocktakes.id, params.stocktakeId),
          eq(stocktakes.branchId, params.branchId),
        ),
      )
      .limit(1);
    const row = header[0];
    if (!row) throw errors.notFound("That count is not here.");
    if (row.status !== "OPEN")
      throw errors.conflict("That count is already closed.");

    const lines = await tx
      .select({
        inventoryItemId: stocktakeLines.inventoryItemId,
        expectedMilli: stocktakeLines.expectedMilli,
        countedMilli: stocktakeLines.countedMilli,
      })
      .from(stocktakeLines)
      .where(
        and(
          eq(stocktakeLines.tenantId, tenantId),
          eq(stocktakeLines.stocktakeId, params.stocktakeId),
        ),
      );

    let adjusted = 0;
    let differences = 0;

    for (const line of lines) {
      if (line.countedMilli === null) continue;
      if (line.countedMilli === line.expectedMilli) continue;
      differences += 1;

      // The shelf may have moved since the count started, so the correction is applied
      // against what the books say now, not against the snapshot.
      const current = await tx
        .select({ quantityMilli: inventoryItems.quantityMilli })
        .from(inventoryItems)
        .where(eq(inventoryItems.id, line.inventoryItemId))
        .limit(1);
      const balance = current[0]?.quantityMilli ?? 0;
      const delta = line.countedMilli - balance;
      if (delta === 0) continue;

      const updated = await tx
        .update(inventoryItems)
        .set({ quantityMilli: line.countedMilli, updatedAt: new Date() })
        .where(
          and(
            eq(inventoryItems.tenantId, tenantId),
            eq(inventoryItems.id, line.inventoryItemId),
            sql`${inventoryItems.quantityMilli} = ${balance}`,
          ),
        )
        .returning({ quantityMilli: inventoryItems.quantityMilli });
      if (!updated[0]) continue;

      await tx.insert(inventoryLedger).values({
        tenantId,
        branchId: params.branchId,
        inventoryItemId: line.inventoryItemId,
        deltaMilli: delta,
        balanceAfterMilli: line.countedMilli,
        reason: "MANUAL_ADJUSTMENT",
        actorUserId: params.actor.userId,
        note: `stocktake ${params.stocktakeId}`,
      });
      adjusted += 1;
    }

    await tx
      .update(stocktakes)
      .set({
        status: "CLOSED",
        closedAt: new Date(),
        closedByUserId: params.actor.userId,
        note: params.note?.trim() || row.note,
      })
      .where(eq(stocktakes.id, params.stocktakeId));

    await writeAuditLog(tx, {
      tenantId,
      branchId: params.branchId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(","),
      action: "stocktake.closed",
      entityType: "stocktake",
      entityId: params.stocktakeId,
      after: { adjusted, differences },
    });

    return { adjusted, differences };
  });
}
