import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { SEED } from '@/db/seed-data';
import { diningTables, orders } from '@/db/schema';
import { createTable, deleteTable, listTables, updateTable } from '@/server/services/tables';
import { createStaffOrder } from '@/server/services/create-order';
import { recordPayment } from '@/server/services/payments';
import { AppError } from '@/server/errors';
import { actorFor, closeDb, db, openDrawer, seed } from '../helpers/db';

/**
 * Table management from the admin screen: rename, re-seat, move floor or zone,
 * and remove. Removal is the part that carries money, so it is refused while an
 * order on that table is still open, and it hides the row rather than erasing it
 * when old orders point at it.
 */

let counter = 0;

beforeAll(async () => {
  await seed();
  await openDrawer();
});
afterAll(async () => {
  await closeDb();
});

async function newTable(number: string, capacity = 2) {
  const manager = await actorFor('manager.maadi@demo.local');
  return createTable(db(), {
    actor: manager,
    branchId: SEED.branchMaadi,
    tableNumber: number,
    floor: 'Ground',
    capacity,
  });
}

async function dineInOrder(tableId: string) {
  const waiter = await actorFor('waiter.maadi@demo.local');
  counter += 1;
  return createStaffOrder(db(), {
    actor: waiter,
    idempotencyKey: `idem-tables-admin-${counter}`,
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

async function tableRow(tableId: string) {
  return (await db().select().from(diningTables).where(eq(diningTables.id, tableId)).limit(1))[0];
}

describe('table management', () => {
  it('renames a table and changes its floor, zone and seats', async () => {
    const created = await newTable('T-EDIT');
    const manager = await actorFor('manager.maadi@demo.local');
    await updateTable(db(), {
      actor: manager,
      tableId: created.tableId,
      tableNumber: 'T-EDITED',
      floor: 'First',
      zone: 'Terrace',
      capacity: 6,
    });

    const row = (await tableRow(created.tableId))!;
    expect(row.tableNumber).toBe('T-EDITED');
    expect(row.floor).toBe('First');
    expect(row.zone).toBe('Terrace');
    expect(row.capacity).toBe(6);

    const listed = await listTables(db(), { tenantId: row.tenantId, branchId: SEED.branchMaadi });
    const seen = listed.find((table) => table.id === created.tableId)!;
    expect(seen.tableNumber).toBe('T-EDITED');
    expect(seen.capacity).toBe(6);
  });

  it('refuses seats that make no sense', async () => {
    const created = await newTable('T-SEATS');
    const manager = await actorFor('manager.maadi@demo.local');
    await expect(
      updateTable(db(), { actor: manager, tableId: created.tableId, capacity: 0 }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('deletes a free table that was never used', async () => {
    const created = await newTable('T-FREE');
    const manager = await actorFor('manager.maadi@demo.local');
    const result = await deleteTable(db(), { actor: manager, tableId: created.tableId });

    expect(result.deleted).toBe(true);
    expect(result.hidden).toBe(false);
    expect(await tableRow(created.tableId)).toBeUndefined();
  });

  it('refuses to delete a table with an open order', async () => {
    const created = await newTable('T-OPEN');
    await dineInOrder(created.tableId);
    const manager = await actorFor('manager.maadi@demo.local');

    const error = await deleteTable(db(), { actor: manager, tableId: created.tableId }).catch((caught) => caught);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe('TABLE_HAS_OPEN_ORDER');
    expect(await tableRow(created.tableId)).toBeDefined();
  });

  it('refuses to delete a table that is occupied even with no open order', async () => {
    const created = await newTable('T-BUSY');
    await db().update(diningTables).set({ status: 'OCCUPIED' }).where(eq(diningTables.id, created.tableId));
    const manager = await actorFor('manager.maadi@demo.local');

    const error = await deleteTable(db(), { actor: manager, tableId: created.tableId }).catch((caught) => caught);
    expect((error as AppError).code).toBe('TABLE_BUSY');
    expect(await tableRow(created.tableId)).toBeDefined();
  });

  it('hides a table that has only closed orders, so the reports keep it', async () => {
    const created = await newTable('T-HISTORY');
    const order = await dineInOrder(created.tableId);
    const cashier = await actorFor('cashier.maadi@demo.local');
    await recordPayment(db(), {
      actor: cashier,
      orderId: order.order.id,
      idempotencyKey: `pay-tables-admin-${counter}`,
      input: { method: 'CASH', amountMinor: order.order.totalMinor },
    });

    const manager = await actorFor('manager.maadi@demo.local');
    const result = await deleteTable(db(), { actor: manager, tableId: created.tableId });

    expect(result.hidden).toBe(true);
    expect(result.deleted).toBe(false);
    const row = (await tableRow(created.tableId))!;
    expect(row.isActive).toBe(false);
    const kept = (await db().select().from(orders).where(eq(orders.id, order.order.id)).limit(1))[0]!;
    expect(kept.tableId).toBe(created.tableId);
    const listed = await listTables(db(), { tenantId: row.tenantId, branchId: SEED.branchMaadi });
    expect(listed.some((table) => table.id === created.tableId)).toBe(false);
  });

  it('brings a hidden table number back instead of splitting its history', async () => {
    const created = await newTable('T-REVIVE');
    const order = await dineInOrder(created.tableId);
    const cashier = await actorFor('cashier.maadi@demo.local');
    await recordPayment(db(), {
      actor: cashier,
      orderId: order.order.id,
      idempotencyKey: `pay-tables-admin-revive-${counter}`,
      input: { method: 'CASH', amountMinor: order.order.totalMinor },
    });
    const manager = await actorFor('manager.maadi@demo.local');
    await deleteTable(db(), { actor: manager, tableId: created.tableId });

    const again = await newTable('T-REVIVE', 4);
    expect(again.tableId).toBe(created.tableId);
    const row = (await tableRow(created.tableId))!;
    expect(row.isActive).toBe(true);
    expect(row.capacity).toBe(4);
    expect(row.status).toBe('AVAILABLE');
  });

  it('refuses a table number that is already in use', async () => {
    await newTable('T-DUP');
    const manager = await actorFor('manager.maadi@demo.local');
    await expect(
      createTable(db(), { actor: manager, branchId: SEED.branchMaadi, tableNumber: 'T-DUP' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('does not let a cashier delete a table', async () => {
    const created = await newTable('T-PERM');
    const cashier = await actorFor('cashier.maadi@demo.local');
    await expect(deleteTable(db(), { actor: cashier, tableId: created.tableId })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(await tableRow(created.tableId)).toBeDefined();
  });

  it('answers not found for a table that is already hidden', async () => {
    const created = await newTable('T-GONE');
    const manager = await actorFor('manager.maadi@demo.local');
    await db().update(diningTables).set({ isActive: false }).where(eq(diningTables.id, created.tableId));
    await expect(deleteTable(db(), { actor: manager, tableId: created.tableId })).rejects.toMatchObject({
      code: 'NOT_FOUND',
    });
  });
});
