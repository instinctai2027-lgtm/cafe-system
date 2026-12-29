import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED, DEMO_MANAGER_PIN } from '@/db/seed-data';
import { createStaffOrder } from '@/server/services/create-order';
import { transitionOrder } from '@/server/services/transition-order';
import { recordPayment } from '@/server/services/payments';
import { AppError } from '@/server/errors';
import { actorFor, closeDb, db, openDrawer, seed, stockMilli } from '../helpers/db';

beforeAll(async () => {
  await seed();
  await openDrawer();
});
afterAll(async () => {
  await closeDb();
});

async function newOrder(key: string, quantity = 1): Promise<string> {
  const actor = await actorFor('waiter.maadi@demo.local');
  const created = await createStaffOrder(db(), {
    actor,
    idempotencyKey: key,
    input: {
      branchId: SEED.branchMaadi,
      tableId: SEED.tables.maadiT2,
      source: 'WAITER',
      serviceType: 'DINE_IN',
      status: 'SUBMITTED',
      items: [{ productId: SEED.products.espresso, quantity, modifierIds: [] }],
    },
  });
  return created.order.id;
}

describe('order state machine', () => {
  it('rejects a transition that skips preparation', async () => {
    const orderId = await newOrder('idem-transition-0001');
    const barista = await actorFor('barista.maadi@demo.local');
    try {
      await transitionOrder(db(), { actor: barista, orderId, input: { to: 'READY' } });
      throw new Error('expected an invalid transition');
    } catch (error) {
      expect((error as AppError).code).toBe('INVALID_TRANSITION');
    }
  });

  it('walks SUBMITTED -> IN_PREP -> READY -> SERVED -> PAID', async () => {
    const orderId = await newOrder('idem-transition-0002');
    const barista = await actorFor('barista.maadi@demo.local');
    const waiter = await actorFor('waiter.maadi@demo.local');
    const cashier = await actorFor('cashier.maadi@demo.local');

    const inPrep = await transitionOrder(db(), { actor: barista, orderId, input: { to: 'IN_PREP' } });
    expect(inPrep.order.status).toBe('IN_PREP');
    expect(inPrep.order.items[0]?.status).toBe('IN_PREP');

    const ready = await transitionOrder(db(), { actor: barista, orderId, input: { to: 'READY' } });
    expect(ready.order.status).toBe('READY');

    const served = await transitionOrder(db(), { actor: waiter, orderId, input: { to: 'SERVED' } });
    expect(served.order.status).toBe('SERVED');

    const payment = await recordPayment(db(), {
      actor: cashier,
      orderId,
      idempotencyKey: 'pay-transition-0002',
      input: { method: 'CASH', amountMinor: served.order.totalMinor },
    });
    expect(payment.fullyPaid).toBe(true);
    expect(payment.order.status).toBe('PAID');
  });

  it('needs a manager PIN to cancel a submitted order, then returns the stock', async () => {
    const beansBefore = await stockMilli(SEED.inventory.maadiBeans);
    const orderId = await newOrder('idem-transition-0003', 2);
    const waiter = await actorFor('waiter.maadi@demo.local');

    expect(await stockMilli(SEED.inventory.maadiBeans)).toBe(beansBefore - 36_000);

    try {
      await transitionOrder(db(), { actor: waiter, orderId, input: { to: 'CANCELLED' } });
      throw new Error('expected a manager approval requirement');
    } catch (error) {
      expect((error as AppError).code).toBe('MANAGER_APPROVAL_REQUIRED');
    }

    try {
      await transitionOrder(db(), {
        actor: waiter,
        orderId,
        input: { to: 'CANCELLED', managerPin: '9999' },
      });
      throw new Error('expected the wrong PIN to be rejected');
    } catch (error) {
      expect((error as AppError).code).toBe('MANAGER_APPROVAL_REQUIRED');
    }

    const cancelled = await transitionOrder(db(), {
      actor: waiter,
      orderId,
      input: { to: 'CANCELLED', managerPin: DEMO_MANAGER_PIN, reason: 'Customer left' },
    });
    expect(cancelled.order.status).toBe('CANCELLED');
    expect(cancelled.order.items[0]?.status).toBe('CANCELLED');
    // Beans are returned; cups stay consumed only if the recipe says so, and
    // the reversal is driven by the ledger, so both are restored exactly.
    expect(await stockMilli(SEED.inventory.maadiBeans)).toBe(beansBefore);
  });

  it('rejects a stale version', async () => {
    const orderId = await newOrder('idem-transition-0004');
    const barista = await actorFor('barista.maadi@demo.local');
    await transitionOrder(db(), { actor: barista, orderId, input: { to: 'IN_PREP' } });
    try {
      await transitionOrder(db(), {
        actor: barista,
        orderId,
        input: { to: 'READY', expectedVersion: 1 },
      });
      throw new Error('expected a version conflict');
    } catch (error) {
      expect((error as AppError).code).toBe('VERSION_CONFLICT');
    }
  });
});
