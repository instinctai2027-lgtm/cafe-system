import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { payments } from '@/db/schema';
import { SEED } from '@/db/seed-data';
import { createStaffOrder } from '@/server/services/create-order';
import { applyOrderDiscount } from '@/server/services/discounts';
import { loadOrderView } from '@/server/services/order-view';
import { updateStationStatus } from '@/server/services/order-items';
import { recordPayment } from '@/server/services/payments';
import { actorFor, closeDb, db, openDrawer, seed } from '../helpers/db';

/**
 * What an order means before the money is in.
 *
 * The cafe cooks first and collects at the till, which is a real workflow and has
 * to stay an explicit one: an order is SUBMITTED and visibly unpaid until the
 * payments cover it, a failed attempt leaves no trace of success, and a retried
 * kitchen tap does not move anything twice.
 */

beforeEach(async () => {
  await seed();
  await openDrawer();
});

afterAll(async () => {
  await closeDb();
});

async function order(key: string, quantity = 1) {
  const waiter = await actorFor('waiter.maadi@demo.local');
  const created = await createStaffOrder(db(), {
    actor: waiter,
    idempotencyKey: `release-${key}`,
    input: {
      branchId: SEED.branchMaadi,
      tableId: SEED.tables.maadiT2,
      source: 'WAITER',
      serviceType: 'DINE_IN',
      status: 'SUBMITTED',
      items: [{ productId: SEED.products.espresso, quantity, modifierIds: [] }],
    },
  });
  return { orderId: created.order.id, cashier: await actorFor('cashier.maadi@demo.local') };
}

describe('an unpaid order is never shown as paid', () => {
  it('stays unpaid after work starts in the kitchen', async () => {
    const { orderId, cashier } = await order('kitchen-first');
    const kitchen = await actorFor('barista.maadi@demo.local');

    const prep = await updateStationStatus(db(), {
      actor: kitchen,
      orderId,
      stations: ['BAR'],
      status: 'IN_PREP',
    });
    expect(prep.order.paidMinor).toBe(0);
    expect(prep.order.dueMinor).toBeGreaterThan(0);
    expect(prep.order.status).not.toBe('PAID');

    const ready = await updateStationStatus(db(), {
      actor: kitchen,
      orderId,
      stations: ['BAR'],
      status: 'READY',
    });
    expect(ready.order.status).not.toBe('PAID');
    expect(ready.order.paidMinor).toBe(0);

    // Only the payment changes that.
    const paid = await recordPayment(db(), {
      actor: cashier,
      orderId,
      idempotencyKey: 'release-pay',
      input: { method: 'CASH', amountMinor: ready.order.totalMinor },
    });
    expect(paid.order.status).toBe('PAID');
    expect(paid.order.dueMinor).toBe(0);
  });

  it('leaves no payment behind when an attempt is refused', async () => {
    const { orderId, cashier } = await order('failed');
    const view = (await loadOrderView(db(), SEED.org, orderId))!;

    let failed = false;
    try {
      await recordPayment(db(), {
        actor: cashier,
        orderId,
        idempotencyKey: 'release-failed',
        input: { method: 'CARD', amountMinor: view.totalMinor + 1 },
      });
    } catch {
      failed = true;
    }
    expect(failed).toBe(true);

    const rows = await db()
      .select()
      .from(payments)
      .where(and(eq(payments.orderId, orderId), isNull(payments.refundOfPaymentId)));
    expect(rows).toHaveLength(0);
    const after = (await loadOrderView(db(), SEED.org, orderId))!;
    expect(after.paidMinor).toBe(0);
    expect(after.status).not.toBe('PAID');
  });
});

describe('a retried kitchen tap', () => {
  it('answers with the same ticket instead of moving it twice', async () => {
    const { orderId } = await order('double-tap');
    const kitchen = await actorFor('barista.maadi@demo.local');

    const first = await updateStationStatus(db(), {
      actor: kitchen,
      orderId,
      stations: ['BAR'],
      status: 'IN_PREP',
    });
    const again = await updateStationStatus(db(), {
      actor: kitchen,
      orderId,
      stations: ['BAR'],
      status: 'IN_PREP',
    });

    expect(again.order.status).toBe(first.order.status);
    expect(again.order.version).toBe(first.order.version);
    const items = again.order.items.filter((item) => item.station === 'BAR');
    expect(items.every((item) => item.status === 'IN_PREP')).toBe(true);
  });
});

describe('a free order is not free by accident', () => {
  it('needs a manager PIN for a hundred percent discount', async () => {
    const { orderId, cashier } = await order('free');

    let code = '';
    try {
      await applyOrderDiscount(db(), {
        actor: cashier,
        orderId,
        kind: 'PERCENT',
        value: 10_000,
        reason: 'on the house',
      });
    } catch (error) {
      code = (error as { code?: string }).code ?? '';
    }
    expect(code).toBe('MANAGER_APPROVAL_REQUIRED');

    const view = (await loadOrderView(db(), SEED.org, orderId))!;
    expect(view.totalMinor).toBeGreaterThan(0);
  });
});
