import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '@/db';
import { diningTables, orders } from '@/db/schema';

/** Statuses that mean the table still has a live bill on it. */
const OPEN_ORDER_STATUSES = ['SUBMITTED', 'IN_PREP', 'READY', 'SERVED'] as const;

/**
 * Free a table when the order that held it ends.
 *
 * Every path that ends an order calls this: fully paid, cancelled, voided. A
 * partially paid order is not an ending - the bill is still open - so the table
 * stays occupied until the balance is settled or the order is cancelled. The
 * update only fires when no other open order sits on the same table, so a
 * second round or a split bill cannot free a table that is still in use.
 */
export async function releaseTableIfIdle(
  tx: Db,
  params: { tenantId: string; tableId: string | null; now?: Date },
): Promise<boolean> {
  if (!params.tableId) return false;
  const now = params.now ?? new Date();

  const stillOpen = await tx
    .select({ id: orders.id })
    .from(orders)
    .where(
      and(
        eq(orders.tenantId, params.tenantId),
        eq(orders.tableId, params.tableId),
        inArray(orders.status, [...OPEN_ORDER_STATUSES]),
      ),
    )
    .limit(1);
  if (stillOpen[0]) return false;

  const updated = await tx
    .update(diningTables)
    .set({ status: 'AVAILABLE', updatedAt: now })
    .where(
      and(
        eq(diningTables.tenantId, params.tenantId),
        eq(diningTables.id, params.tableId),
        eq(diningTables.status, 'OCCUPIED'),
      ),
    )
    .returning({ id: diningTables.id });
  return Boolean(updated[0]);
}
