import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { SEED, DEMO_MANAGER_PIN } from '@/db/seed-data';
import { diningTables } from '@/db/schema';
import { createStaffOrder } from '@/server/services/create-order';
import { recordPayment } from '@/server/services/payments';
import { transitionOrder } from '@/server/services/transition-order';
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
    idempotencyKey: `idem-table-${counter}`,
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

describe('table release', () => {
  it('marks the table busy when an order is sent', async () => {
    const table = SEED.tables.maadiT1;
    await dineInOrder(table);
    expect(await tableStatus(table)).toBe('OCCUPIED');
  });

  it('frees the table when the order is fully paid', async () => {
    const table = '00000000-0000-4000-8000-000000000601';
    const cashier = await actorFor('cashier.maadi@demo.local');
    const created = await dineInOrder(table);
    await recordPayment(db(), {
      actor: cashier,
      orderId: created.order.id,
      idempotencyKey: `pay-table-${counter}`,
      input: { method: 'CASH', amountMinor: created.order.totalMinor },
    });
    expect(await tableStatus(table)).toBe('AVAILABLE');
  });

  it('keeps the table busy while the bill is only partly paid', async () => {
    const table = '00000000-0000-4000-8000-000000000602';
    const cashier = await actorFor('cashier.maadi@demo.local');
    const created = await dineInOrder(table);
    await recordPayment(db(), {
      actor: cashier,
      orderId: created.order.id,
      idempotencyKey: `pay-partial-${counter}`,
      input: { method: 'CASH', amountMinor: 100 },
    });
    expect(await tableStatus(table)).toBe('OCCUPIED');
  });

  it('frees the table when the order is cancelled', async () => {
    const table = '00000000-0000-4000-8000-000000000603';
    const manager = await actorFor('manager.maadi@demo.local');
    const created = await dineInOrder(table);
    await transitionOrder(db(), {
      actor: manager,
      orderId: created.order.id,
      input: { to: 'CANCELLED', reason: 'customer left', managerPin: DEMO_MANAGER_PIN },
    });
    expect(await tableStatus(table)).toBe('AVAILABLE');
  });
});
