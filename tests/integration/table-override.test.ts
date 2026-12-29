import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, desc, eq } from 'drizzle-orm';
import { SEED, DEMO_MANAGER_PIN } from '@/db/seed-data';
import { auditLogs, diningTables, orders } from '@/db/schema';
import { createStaffOrder } from '@/server/services/create-order';
import { recordPayment } from '@/server/services/payments';
import { freeTableManually, inspectTable } from '@/server/services/table-override';
import { AppError } from '@/server/errors';
import { actorFor, closeDb, db, openDrawer, seed } from '../helpers/db';

beforeAll(async () => {
  await seed();
  await openDrawer();
});
afterAll(async () => {
  await closeDb();
});

let counter = 0;
async function dineInOrder(tableId: string) {
  const waiter = await actorFor('waiter.maadi@demo.local');
  counter += 1;
  return createStaffOrder(db(), {
    actor: waiter,
    idempotencyKey: `idem-free-${counter}`,
    input: {
      branchId: SEED.branchMaadi,
      source: 'WAITER',
      serviceType: 'DINE_IN',
      tableId,
      status: 'SUBMITTED',
      items: [{ productId: SEED.products.flatWhite, quantity: 1, modifierIds: [SEED.modifiers.sizeLarge] }],
    },
  });
}

async function tableStatus(tableId: string) {
  const row = (await db().select().from(diningTables).where(eq(diningTables.id, tableId)).limit(1))[0]!;
  return row.status;
}

async function lastTableAudit(tableId: string) {
  const rows = await db()
    .select()
    .from(auditLogs)
    .where(and(eq(auditLogs.action, 'table.freed_manually'), eq(auditLogs.entityId, tableId)))
    .orderBy(desc(auditLogs.createdAt))
    .limit(1);
  return rows[0] ?? null;
}

describe('freeing a table by hand', () => {
  it('frees a table that has nothing open on it, and says who did it', async () => {
    const table = SEED.tables.maadiT5;
    const manager = await actorFor('manager.maadi@demo.local');
    // The demo seed can leave a sample order on a table; this test is about the
    // no-bill path, so clear the table first.
    await db().update(orders).set({ status: 'CANCELLED' }).where(and(eq(orders.tableId, table), eq(orders.status, 'SUBMITTED')));
    await db().update(diningTables).set({ status: 'AVAILABLE' }).where(eq(diningTables.id, table));
    const before = await freeTableManually(db(), { actor: manager, tableId: table, input: {} });
    expect(before.status).toBe('AVAILABLE');
    expect(before.cancelledOrders).toEqual([]);

    // Occupy it, then free it: no bill to cancel, and the action is on the record.
    const created = await dineInOrder(table);
    expect(await tableStatus(table)).toBe('OCCUPIED');
    // Settle the bill directly so the table is left busy with nothing open on it -
    // exactly the stuck state this override exists for.
    await db().update(orders).set({ status: 'CANCELLED' }).where(eq(orders.id, created.order.id));
    expect(await tableStatus(table)).toBe('OCCUPIED');
    const freed = await freeTableManually(db(), { actor: manager, tableId: table, input: { note: 'customer left' } });
    expect(freed.status).toBe('AVAILABLE');
    expect(freed.cancelledOrders).toEqual([]);
    expect(await tableStatus(table)).toBe('AVAILABLE');

    const audit = await lastTableAudit(table);
    expect(audit).not.toBeNull();
    expect(audit?.actorUserId).toBe(manager.userId);
    expect(audit?.branchId).toBe(SEED.branchMaadi);
    expect((audit?.metadata as Record<string, unknown> | null)?.['note']).toBe('customer left');
  });

  it('refuses to free a table with an unpaid order without a manager PIN', async () => {
    const table = SEED.tables.maadiT6;
    const waiter = await actorFor('waiter.maadi@demo.local');
    const created = await dineInOrder(table);

    await expect(freeTableManually(db(), { actor: waiter, tableId: table, input: {} })).rejects.toMatchObject({
      code: 'MANAGER_APPROVAL_REQUIRED',
    });

    // Nothing moved: the table is still busy and the order is still live.
    expect(await tableStatus(table)).toBe('OCCUPIED');
    const order = (await db().select().from(orders).where(eq(orders.id, created.order.id)).limit(1))[0]!;
    expect(order.status).toBe('SUBMITTED');

    const inspected = await inspectTable(db(), { actor: waiter, tableId: table });
    expect(inspected.openOrders).toHaveLength(1);
    expect(inspected.openOrders[0]?.dueMinor).toBe(created.order.totalMinor);
  });

  it('cancels the unpaid order and frees the table when the manager PIN is given', async () => {
    const table = SEED.tables.maadiT7;
    const waiter = await actorFor('waiter.maadi@demo.local');
    const created = await dineInOrder(table);

    const result = await freeTableManually(db(), {
      actor: waiter,
      tableId: table,
      input: { managerPin: DEMO_MANAGER_PIN, note: 'walked out' },
    });
    expect(result.cancelledOrders).toEqual([created.order.orderNumber]);
    expect(result.status).toBe('AVAILABLE');
    expect(await tableStatus(table)).toBe('AVAILABLE');

    const order = (await db().select().from(orders).where(eq(orders.id, created.order.id)).limit(1))[0]!;
    expect(order.status).toBe('CANCELLED');

    const audit = await lastTableAudit(table);
    expect(audit?.actorUserId).toBe(waiter.userId);
    expect((audit?.metadata as Record<string, unknown> | null)?.['cancelledOrders']).toEqual([
      created.order.orderNumber,
    ]);
  });

  it('rejects a wrong PIN and leaves the bill alone', async () => {
    const table = SEED.tables.maadiT8;
    const waiter = await actorFor('waiter.maadi@demo.local');
    const created = await dineInOrder(table);

    await expect(
      freeTableManually(db(), { actor: waiter, tableId: table, input: { managerPin: '9999' } }),
    ).rejects.toBeInstanceOf(AppError);

    expect(await tableStatus(table)).toBe('OCCUPIED');
    const order = (await db().select().from(orders).where(eq(orders.id, created.order.id)).limit(1))[0]!;
    expect(order.status).toBe('SUBMITTED');
  });

  it('frees a table whose order is already fully paid without cancelling it', async () => {
    const table = '00000000-0000-4000-8000-000000000603'; // Maadi T4
    const cashier = await actorFor('cashier.maadi@demo.local');
    const waiter = await actorFor('waiter.maadi@demo.local');
    const created = await dineInOrder(table);
    await recordPayment(db(), {
      actor: cashier,
      orderId: created.order.id,
      idempotencyKey: `pay-free-${counter}`,
      input: { method: 'CASH', amountMinor: created.order.totalMinor },
    });
    // Paying already freed it; put it back to busy to exercise the override on a
    // settled order, which must not cancel anything.
    await db().update(diningTables).set({ status: 'OCCUPIED' }).where(eq(diningTables.id, table));

    const result = await freeTableManually(db(), { actor: waiter, tableId: table, input: {} });
    expect(result.status).toBe('AVAILABLE');
    expect(result.cancelledOrders).toEqual([]);

    const order = (await db().select().from(orders).where(eq(orders.id, created.order.id)).limit(1))[0]!;
    expect(order.status).not.toBe('CANCELLED');
  });
});
