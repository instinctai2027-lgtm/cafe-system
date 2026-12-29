import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '@/db/seed-data';
import { createStaffOrder } from '@/server/services/create-order';
import { updateItemStatus } from '@/server/services/order-items';
import { transitionOrder } from '@/server/services/transition-order';
import { recordPayment } from '@/server/services/payments';
import { AppError } from '@/server/errors';
import { actorFor, closeDb, db, openDrawer, seed } from '../helpers/db';

beforeAll(async () => {
  await seed();
  await openDrawer();
});
afterAll(async () => {
  await closeDb();
});

describe('item-level preparation', () => {
  it('rolls a single-station order up to READY as its items finish', async () => {
    const waiter = await actorFor('waiter.maadi@demo.local');
    const barista = await actorFor('barista.maadi@demo.local');
    const created = await createStaffOrder(db(), {
      actor: waiter,
      idempotencyKey: 'idem-items-0001',
      input: {
        branchId: SEED.branchMaadi,
        source: 'WAITER',
        serviceType: 'TAKEAWAY',
        status: 'SUBMITTED',
        items: [{ productId: SEED.products.espresso, quantity: 1, modifierIds: [] }],
      },
    });
    const orderId = created.order.id;
    const itemId = created.order.items[0]!.id;

    const started = await updateItemStatus(db(), { actor: barista, orderId, itemId, status: 'IN_PREP' });
    expect(started.order.status).toBe('IN_PREP');
    expect(started.order.items[0]?.status).toBe('IN_PREP');

    const ready = await updateItemStatus(db(), { actor: barista, orderId, itemId, status: 'READY' });
    expect(ready.order.status).toBe('READY');

    // Delivery is one act for the whole order: a station cannot hand a single
    // line over, and the order only reaches SERVED when the waiter does.
    await expect(
      updateItemStatus(db(), { actor: barista, orderId, itemId, status: 'SERVED' }),
    ).rejects.toThrow(/handed over once/);
  });

  it('does not mark a multi-station order ready while another station is still working', async () => {
    const waiter = await actorFor('waiter.maadi@demo.local');
    const barista = await actorFor('barista.maadi@demo.local');
    const created = await createStaffOrder(db(), {
      actor: waiter,
      idempotencyKey: 'idem-items-0002',
      input: {
        branchId: SEED.branchMaadi,
        source: 'WAITER',
        serviceType: 'TAKEAWAY',
        status: 'SUBMITTED',
        items: [
          { productId: SEED.products.espresso, quantity: 1, modifierIds: [] },
          { productId: SEED.products.croissant, quantity: 1, modifierIds: [] },
        ],
      },
    });
    const barItem = created.order.items.find((item) => item.station === 'BAR')!;
    const result = await updateItemStatus(db(), {
      actor: barista,
      orderId: created.order.id,
      itemId: barItem.id,
      status: 'READY',
    });
    expect(result.order.status).toBe('SUBMITTED');
    expect(result.order.items.find((item) => item.id === barItem.id)?.status).toBe('READY');
  });

  it('refuses to prepare an order that is already paid', async () => {
    const waiter = await actorFor('waiter.maadi@demo.local');
    const barista = await actorFor('barista.maadi@demo.local');
    const cashier = await actorFor('cashier.maadi@demo.local');
    const created = await createStaffOrder(db(), {
      actor: waiter,
      idempotencyKey: 'idem-items-0003',
      input: {
        branchId: SEED.branchMaadi,
        source: 'WAITER',
        // Dine-in on purpose: handing a takeaway order over now needs its receipt
        // scanned at the branch, and this test is about item preparation.
        serviceType: 'DINE_IN',
        status: 'SUBMITTED',
        items: [{ productId: SEED.products.water, quantity: 1, modifierIds: [] }],
      },
    });
    await transitionOrder(db(), { actor: barista, orderId: created.order.id, input: { to: 'IN_PREP' } });
    await transitionOrder(db(), { actor: barista, orderId: created.order.id, input: { to: 'READY' } });
    await transitionOrder(db(), { actor: waiter, orderId: created.order.id, input: { to: 'SERVED' } });
    await recordPayment(db(), {
      actor: cashier,
      orderId: created.order.id,
      idempotencyKey: 'idem-items-pay-0003',
      input: { method: 'CASH', amountMinor: created.order.totalMinor },
    });

    try {
      await updateItemStatus(db(), {
        actor: barista,
        orderId: created.order.id,
        itemId: created.order.items[0]!.id,
        status: 'IN_PREP',
      });
      throw new Error('expected a rejection');
    } catch (error) {
      expect((error as AppError).code).toBe('INVALID_TRANSITION');
    }
  });
});
