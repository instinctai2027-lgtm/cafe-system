import { and, eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { auditLogs } from '@/db/schema';
import { DEMO_MANAGER_PIN, SEED } from '@/db/seed-data';
import { createStaffOrder } from '@/server/services/create-order';
import { updateStationStatus } from '@/server/services/order-items';
import { actorFor, closeDb, db, openDrawer, seed } from '../helpers/db';

/**
 * The station board.
 *
 * Bar and kitchen are separate boards over the same order: finishing the drinks
 * must not claim the food is ready, a ticket that is done stays visible where the
 * pass can see it, and a mistake can be undone by a manager without cancelling the
 * order and losing its number.
 */

beforeEach(async () => {
  await seed();
  await openDrawer();
});

afterAll(async () => {
  await closeDb();
});

/** One espresso (bar) and one sandwich (kitchen) on the same bill. */
async function mixedOrder(key: string) {
  const waiter = await actorFor('waiter.maadi@demo.local');
  const created = await createStaffOrder(db(), {
    actor: waiter,
    idempotencyKey: `station-${key}`,
    input: {
      branchId: SEED.branchMaadi,
      tableId: SEED.tables.maadiT2,
      source: 'WAITER',
      serviceType: 'DINE_IN',
      status: 'SUBMITTED',
      items: [
        { productId: SEED.products.espresso, quantity: 1, modifierIds: [] },
        { productId: SEED.products.croissant, quantity: 1, modifierIds: [] },
      ],
    },
  });
  return created.order.id;
}

describe('bar and kitchen are independent', () => {
  it('finishes the drinks without touching the food', async () => {
    const orderId = await mixedOrder('split-stations');
    const barista = await actorFor('barista.maadi@demo.local');

    const prep = await updateStationStatus(db(), {
      actor: barista,
      orderId,
      stations: ['BAR'],
      status: 'IN_PREP',
    });
    const bar = prep.order.items.filter((item) => item.station === 'BAR');
    const kitchen = prep.order.items.filter((item) => item.station !== 'BAR');
    expect(bar.every((item) => item.status === 'IN_PREP')).toBe(true);
    expect(kitchen.every((item) => item.status === 'PENDING')).toBe(true);

    const ready = await updateStationStatus(db(), {
      actor: barista,
      orderId,
      stations: ['BAR'],
      status: 'READY',
    });
    expect(ready.order.items.filter((item) => item.station === 'BAR').every((item) => item.status === 'READY')).toBe(
      true,
    );
    // The food is still where it was: the bar's tap never claims the kitchen's work.
    expect(
      ready.order.items.filter((item) => item.station !== 'BAR').every((item) => item.status === 'PENDING'),
    ).toBe(true);
  });

  it('keeps a finished ticket on the board until it is handed over', async () => {
    const orderId = await mixedOrder('stays-visible');
    const barista = await actorFor('barista.maadi@demo.local');
    await updateStationStatus(db(), { actor: barista, orderId, stations: ['BAR'], status: 'IN_PREP' });
    const ready = await updateStationStatus(db(), { actor: barista, orderId, stations: ['BAR'], status: 'READY' });

    const bar = ready.order.items.filter((item) => item.station === 'BAR');
    expect(bar.every((item) => item.status === 'READY')).toBe(true);
    // Nothing hands the drink over by itself: only a delivery action does that.
    expect(ready.order.status).not.toBe('SERVED');
  });
});

describe('undo', () => {
  it('refuses to put a finished ticket back without a manager PIN', async () => {
    const orderId = await mixedOrder('undo-nopin');
    const barista = await actorFor('barista.maadi@demo.local');
    await updateStationStatus(db(), { actor: barista, orderId, stations: ['BAR'], status: 'IN_PREP' });
    await updateStationStatus(db(), { actor: barista, orderId, stations: ['BAR'], status: 'READY' });

    let code = '';
    try {
      await updateStationStatus(db(), { actor: barista, orderId, stations: ['BAR'], status: 'IN_PREP' });
    } catch (error) {
      code = (error as { code?: string }).code ?? '';
    }
    expect(code).toBe('MANAGER_APPROVAL_REQUIRED');
  });

  it('puts it back with a manager PIN and says who approved it', async () => {
    const orderId = await mixedOrder('undo-pin');
    const barista = await actorFor('barista.maadi@demo.local');
    await updateStationStatus(db(), { actor: barista, orderId, stations: ['BAR'], status: 'IN_PREP' });
    await updateStationStatus(db(), { actor: barista, orderId, stations: ['BAR'], status: 'READY' });

    const undone = await updateStationStatus(db(), {
      actor: barista,
      orderId,
      stations: ['BAR'],
      status: 'IN_PREP',
      managerPin: DEMO_MANAGER_PIN,
      reason: 'wrong ticket',
    });
    expect(undone.order.items.filter((item) => item.station === 'BAR').every((item) => item.status === 'IN_PREP')).toBe(
      true,
    );

    const entries = await db()
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, orderId), eq(auditLogs.action, 'order.station_status_changed')));
    const last = entries[entries.length - 1];
    const after = last?.after as { undoApprovedBy?: string; reason?: string } | undefined;
    expect(after?.undoApprovedBy).toBeTruthy();
    expect(after?.reason).toBe('wrong ticket');
  });

  it('writes the ticket history line by line', async () => {
    const orderId = await mixedOrder('history');
    const barista = await actorFor('barista.maadi@demo.local');
    await updateStationStatus(db(), { actor: barista, orderId, stations: ['BAR'], status: 'IN_PREP' });

    const entries = await db()
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, orderId), eq(auditLogs.action, 'order.station_status_changed')));
    const after = entries[0]?.after as { items?: { id: string; status: string }[] } | undefined;
    expect(after?.items?.length).toBeGreaterThan(0);
    expect(after?.items?.every((item) => item.status === 'IN_PREP')).toBe(true);
  });
});
