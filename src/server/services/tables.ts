import { and, eq } from 'drizzle-orm';
import type { Db } from '@/db';
import { diningTables } from '@/db/schema';
import type { TableStatus } from '@/lib/orders/types';
import { withReadRetry } from '@/db/retry';

export interface TableView {
  readonly id: string;
  readonly tableNumber: string;
  readonly floor: string;
  readonly zone: string | null;
  readonly capacity: number;
  readonly status: TableStatus;
}

export async function listTables(
  db: Db,
  params: { tenantId: string; branchId: string },
): Promise<TableView[]> {
  return withReadRetry(() => loadListTables(db, params));
}

async function loadListTables(
  db: Db,
  params: { tenantId: string; branchId: string },
): Promise<TableView[]> {
  const rows = await db
    .select({
      id: diningTables.id,
      tableNumber: diningTables.tableNumber,
      floor: diningTables.floor,
      zone: diningTables.zone,
      capacity: diningTables.capacity,
      status: diningTables.status,
    })
    .from(diningTables)
    .where(
      and(
        eq(diningTables.tenantId, params.tenantId),
        eq(diningTables.branchId, params.branchId),
        eq(diningTables.isActive, true),
      ),
    )
    .orderBy(diningTables.floor, diningTables.tableNumber);
  return rows;
}
