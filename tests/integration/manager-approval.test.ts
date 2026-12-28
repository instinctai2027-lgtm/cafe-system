import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { SEED, DEMO_MANAGER_PIN } from '@/db/seed-data';
import { diningTables, users } from '@/db/schema';
import { createStaffOrder } from '@/server/services/create-order';
import { applyOrderDiscount } from '@/server/services/discounts';
import { freeTableManually } from '@/server/services/table-override';
import { resetPersonSecret } from '@/server/services/users-admin';
import '@/server/errors';
import { db, seed, closeDb, actorFor } from '../helpers/db';

/**
 * Who is allowed to approve.
 *
 * The admin screen lets a PIN be set on any member of staff, including a waiter.
 * That is only harmless if the approval check demands more than "this PIN
 * belongs to somebody": it has to be the PIN of a user who actually holds the
 * approving role on that branch. These tests are that claim, checked.
 */

beforeAll(async () => {
  await seed();
});
afterAll(async () => {
  await closeDb();
});

async function waiterWithPin(): Promise<string> {
  const manager = await actorFor('manager.maadi@demo.local');
  const waiter = await actorFor('waiter.maadi@demo.local');
  await resetPersonSecret(db(), { actor: manager, userId: waiter.userId, pin: '1357' });
  const row = (await db().select().from(users).where(eq(users.id, waiter.userId)).limit(1))[0]!;
  expect(row.pinHash).not.toBeNull();
  return '1357';
}

async function orderOnTable(tableId: string, key: string) {
  const waiter = await actorFor('waiter.maadi@demo.local');
  return createStaffOrder(db(), {
    actor: waiter,
    idempotencyKey: key,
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

describe('a PIN on a waiter does not grant approval', () => {
  it('is refused when a cashier types a waiter PIN to approve a discount above the threshold', async () => {
    const pin = await waiterWithPin();
    // The cashier is the one who can apply a discount at all; the PIN they type is
    // what must be a manager's.
    const cashier = await actorFor('cashier.maadi@demo.local');
    const created = await orderOnTable(SEED.tables.maadiT2, 'idem-pin-discount');

    await expect(
      applyOrderDiscount(db(), {
        actor: cashier,
        orderId: created.order.id,
        kind: 'PERCENT',
        value: 2000,
        managerPin: pin,
        reason: 'staff meal',
      }),
    ).rejects.toMatchObject({ code: 'MANAGER_APPROVAL_REQUIRED' });
  });

  it('is refused when a waiter tries to free a table that still owes money', async () => {
    const pin = await waiterWithPin();
    const waiter = await actorFor('waiter.maadi@demo.local');
    await orderOnTable(SEED.tables.maadiT3, 'idem-pin-free');

    await expect(
      freeTableManually(db(), { actor: waiter, tableId: SEED.tables.maadiT3, input: { managerPin: pin } }),
    ).rejects.toMatchObject({ code: 'MANAGER_APPROVAL_REQUIRED' });

    const table = (await db().select().from(diningTables).where(eq(diningTables.id, SEED.tables.maadiT3)).limit(1))[0]!;
    expect(table.status).toBe('OCCUPIED');
  });

  it('still accepts the real branch manager PIN', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const cashier = await actorFor('cashier.maadi@demo.local');
    const created = await orderOnTable(SEED.tables.maadiT4, 'idem-pin-manager');

    const result = await applyOrderDiscount(db(), {
      actor: cashier,
      orderId: created.order.id,
      kind: 'PERCENT',
      value: 2000,
      managerPin: DEMO_MANAGER_PIN,
      reason: 'staff meal',
    });
    expect(result.discountMinor).toBeGreaterThan(0);
    expect(manager.roles.map((role) => role.code)).toContain('BRANCH_MANAGER');
  });
});
