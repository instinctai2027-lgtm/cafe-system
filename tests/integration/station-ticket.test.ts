import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '@/db/seed-data';
import { createStaffOrder } from '@/server/services/create-order';
import { updateStationStatus } from '@/server/services/order-items';
import { transitionOrder } from '@/server/services/transition-order';
import { recordPayment } from '@/server/services/payments';
import { listOrdersForActor } from '@/server/services/orders-read';
import { branchReport } from '@/server/services/reports';
import { actorFor, closeDb, db, openDrawer, seed } from '../helpers/db';

beforeAll(async () => {
  await seed();
  await openDrawer();
});
afterAll(async () => {
  await closeDb();
});

/** A paid takeaway order with two drinks on the bar. */
async function paidDrinkOrder(key: string, quantity = 2) {
  const waiter = await actorFor('waiter.maadi@demo.local');
  const created = await createStaffOrder(db(), {
    actor: waiter,
    idempotencyKey: key,
    input: {
      branchId: SEED.branchMaadi,
      source: 'WAITER',
      serviceType: 'DINE_IN',
      status: 'SUBMITTED',
      items: [{ productId: SEED.products.espresso, quantity, modifierIds: [] }],
    },
  });
  const cashier = await actorFor('cashier.maadi@demo.local');
  const paid = await recordPayment(db(), {
    actor: cashier,
    orderId: created.order.id,
    idempotencyKey: `${key}-pay`,
    input: { method: 'CASH', amountMinor: created.order.totalMinor },
  });
  return paid.order;
}

describe('one button for the whole ticket', () => {
  it('moves every drink of the ticket at once and leaves nothing behind', async () => {
    const barista = await actorFor('barista.maadi@demo.local');
    const order = await paidDrinkOrder('idem-station-0001', 3);

    const started = await updateStationStatus(db(), {
      actor: barista,
      orderId: order.id,
      stations: ['BAR'],
      status: 'IN_PREP',
    });
    expect(started.order.items.every((item) => item.status === 'IN_PREP')).toBe(true);

    const finished = await updateStationStatus(db(), {
      actor: barista,
      orderId: order.id,
      stations: ['BAR'],
      status: 'READY',
    });
    expect(finished.order.items.every((item) => item.status === 'READY')).toBe(true);

    // Nothing is left for the bar, so the ticket is not on its list any more.
    const board = await listOrdersForActor(db(), {
      actor: barista,
      query: { branchId: SEED.branchMaadi, statuses: ['SUBMITTED', 'IN_PREP', 'READY', 'PAID'], station: ['BAR'] },
    });
    expect(board.orders.some((entry) => entry.id === order.id)).toBe(false);
  });
});

describe('the pass: ready to hand over', () => {
  it('lists a paid order whose drinks are made, whatever its payment state', async () => {
    const waiter = await actorFor('waiter.maadi@demo.local');
    const barista = await actorFor('barista.maadi@demo.local');
    const order = await paidDrinkOrder('idem-ready-0001');
    // The money came in first, so the order sits at PAID while the bar works.
    expect(order.status).toBe('PAID');

    await updateStationStatus(db(), {
      actor: barista,
      orderId: order.id,
      stations: ['BAR'],
      status: 'IN_PREP',
    });
    await updateStationStatus(db(), {
      actor: barista,
      orderId: order.id,
      stations: ['BAR'],
      status: 'READY',
    });

    const pass = await listOrdersForActor(db(), {
      actor: waiter,
      query: { branchId: SEED.branchMaadi, readyToDeliver: true },
    });
    expect(pass.orders.some((entry) => entry.id === order.id)).toBe(true);

    // The waiter hands the whole order over once, and it leaves the pass.
    const served = await transitionOrder(db(), {
      actor: waiter,
      orderId: order.id,
      input: { to: 'SERVED' },
    });
    expect(served.order.status).toBe('SERVED');

    const after = await listOrdersForActor(db(), {
      actor: waiter,
      query: { branchId: SEED.branchMaadi, readyToDeliver: true },
    });
    expect(after.orders.some((entry) => entry.id === order.id)).toBe(false);
  });

  it('does not list an order a station is still working on', async () => {
    const waiter = await actorFor('waiter.maadi@demo.local');
    const order = await paidDrinkOrder('idem-ready-0002');
    const pass = await listOrdersForActor(db(), {
      actor: waiter,
      query: { branchId: SEED.branchMaadi, readyToDeliver: true },
    });
    expect(pass.orders.some((entry) => entry.id === order.id)).toBe(false);
  });
});

describe('revenue counts money, not a label', () => {
  it('keeps an order that was paid and then handed over in the day’s takings', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const barista = await actorFor('barista.maadi@demo.local');
    const waiter = await actorFor('waiter.maadi@demo.local');
    const order = await paidDrinkOrder('idem-revenue-0001');

    await updateStationStatus(db(), { actor: barista, orderId: order.id, stations: ['BAR'], status: 'IN_PREP' });
    await updateStationStatus(db(), { actor: barista, orderId: order.id, stations: ['BAR'], status: 'READY' });
    const served = await transitionOrder(db(), { actor: waiter, orderId: order.id, input: { to: 'SERVED' } });
    expect(served.order.status).toBe('SERVED');

    const report = await branchReport(db(), { actor: manager, branchId: SEED.branchMaadi, days: 1 });
    const today = report.daily[report.daily.length - 1];
    expect(today?.grossMinor ?? 0).toBeGreaterThanOrEqual(order.totalMinor);
  });
});
