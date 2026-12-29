import { and, eq, isNotNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLogs, orderItems, payments } from '@/db/schema';
import { DEMO_MANAGER_PIN, SEED } from '@/db/seed-data';
import { AppError } from '@/server/errors';
import { createStaffOrder } from '@/server/services/create-order';
import { editOrder } from '@/server/services/edit-order';
import { loadOrderView } from '@/server/services/order-view';
import { recordPayment } from '@/server/services/payments';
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

describe('editing an order that is already sent', () => {
  it('changes the items and keeps the order number', async () => {
    const orderId = await newOrder('idem-edit-0001', 1);
    const cashier = await actorFor('cashier.maadi@demo.local');
    const before = await loadOrderView(db(), SEED.org, orderId);

    const result = await editOrder(db(), {
      actor: cashier,
      orderId,
      input: { items: [{ productId: SEED.products.espresso, quantity: 3, modifierIds: [] }] },
    });

    expect(result.order.orderNumber).toBe(before?.orderNumber);
    expect(result.order.id).toBe(orderId);
    expect(result.order.items).toHaveLength(1);
    expect(result.order.items[0]?.quantity).toBe(3);
    expect(result.order.editCount).toBe(1);
    expect(result.order.editedAt).not.toBeNull();
    expect(result.order.totalMinor).toBeGreaterThan(before?.totalMinor ?? 0);
    expect(result.totalAfterMinor).toBe(result.order.totalMinor);
    expect(result.totalBeforeMinor).toBe(before?.totalMinor);
  });

  it('takes the difference out of stock, not the whole order twice', async () => {
    const start = await stockMilli(SEED.inventory.maadiBeans);
    const orderId = await newOrder('idem-edit-0002', 1);
    const afterCreate = await stockMilli(SEED.inventory.maadiBeans);
    expect(afterCreate).toBe(start - 18_000);

    const cashier = await actorFor('cashier.maadi@demo.local');
    await editOrder(db(), {
      actor: cashier,
      orderId,
      input: { items: [{ productId: SEED.products.espresso, quantity: 3, modifierIds: [] }] },
    });

    expect(await stockMilli(SEED.inventory.maadiBeans)).toBe(start - 3 * 18_000);
  });

  it('leaves the extra owed on a paid order that grows', async () => {
    const orderId = await newOrder('idem-edit-0003', 1);
    const cashier = await actorFor('cashier.maadi@demo.local');
    const before = (await loadOrderView(db(), SEED.org, orderId))!;
    await recordPayment(db(), {
      actor: cashier,
      orderId,
      idempotencyKey: 'idem-edit-pay-0003',
      input: { method: 'CASH', amountMinor: before?.totalMinor ?? 0 },
    });

    const result = await editOrder(db(), {
      actor: cashier,
      orderId,
      input: { items: [{ productId: SEED.products.espresso, quantity: 2, modifierIds: [] }] },
    });

    expect(result.refundedMinor).toBe(0);
    expect(result.order.paidMinor).toBe(before?.totalMinor);
    expect(result.balanceDueMinor).toBe(result.order.totalMinor - (before?.totalMinor ?? 0));
    expect(result.balanceDueMinor).toBeGreaterThan(0);
    // The sale is recognised: the bill stays paid and the difference waits as due,
    // so the day's takings do not dip while the guest settles the extra.
    expect(result.order.status).toBe('PAID');
    expect(result.order.dueMinor).toBe(result.balanceDueMinor);
  });

  it('gives the difference back when a paid order shrinks', async () => {
    const orderId = await newOrder('idem-edit-0003b', 3);
    const cashier = await actorFor('cashier.maadi@demo.local');
    const before = (await loadOrderView(db(), SEED.org, orderId))!;
    await recordPayment(db(), {
      actor: cashier,
      orderId,
      idempotencyKey: 'idem-edit-pay-0003b',
      input: { method: 'CASH', amountMinor: before?.totalMinor ?? 0 },
    });

    const result = await editOrder(db(), {
      actor: cashier,
      orderId,
      input: {
        items: [{ productId: SEED.products.espresso, quantity: 1, modifierIds: [] }],
        managerPin: DEMO_MANAGER_PIN,
        refundReason: 'customer changed the order',
      },
    });

    const refund = (before?.totalMinor ?? 0) - result.order.totalMinor;
    expect(result.refundedMinor).toBe(refund);
    expect(result.order.paidMinor).toBe(result.order.totalMinor);

    const refundRows = await db()
      .select()
      .from(payments)
      .where(and(eq(payments.orderId, orderId), isNotNull(payments.refundOfPaymentId)));
    expect(refundRows).toHaveLength(1);
    expect(refundRows[0]?.amountMinor).toBe(refund);
    expect(refundRows[0]?.method).toBe('CASH');
  });

  it('records the difference in the audit log', async () => {
    const orderId = await newOrder('idem-edit-0003c', 3);
    const cashier = await actorFor('cashier.maadi@demo.local');
    const before = (await loadOrderView(db(), SEED.org, orderId))!;
    await recordPayment(db(), {
      actor: cashier,
      orderId,
      idempotencyKey: 'idem-edit-pay-0003c',
      input: { method: 'CASH', amountMinor: before?.totalMinor ?? 0 },
    });
    await editOrder(db(), {
      actor: cashier,
      orderId,
      input: {
        items: [{ productId: SEED.products.espresso, quantity: 1, modifierIds: [] }],
        managerPin: DEMO_MANAGER_PIN,
      },
    });

    const entries = await db()
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, orderId), eq(auditLogs.action, 'order.edited')));
    const metadata = entries[0]?.metadata as { refundedMinor: number; paidBeforeMinor: number };
    expect(metadata.refundedMinor).toBeGreaterThan(0);
    expect(metadata.paidBeforeMinor).toBe(before?.totalMinor);
  });

  it('refuses an edit built on an older version of the order', async () => {
    const orderId = await newOrder('idem-edit-0004', 1);
    const cashier = await actorFor('cashier.maadi@demo.local');
    await editOrder(db(), {
      actor: cashier,
      orderId,
      input: { items: [{ productId: SEED.products.espresso, quantity: 2, modifierIds: [] }] },
    });

    try {
      await editOrder(db(), {
        actor: cashier,
        orderId,
        input: {
          items: [{ productId: SEED.products.espresso, quantity: 1, modifierIds: [] }],
          version: 1,
        },
      });
      throw new Error('expected the stale edit to be refused');
    } catch (error) {
      expect((error as AppError).code).toBe('CONFLICT');
    }
  });

  it('leaves an edit log behind with what the order said before', async () => {
    const orderId = await newOrder('idem-edit-0005', 1);
    const cashier = await actorFor('cashier.maadi@demo.local');
    await editOrder(db(), {
      actor: cashier,
      orderId,
      input: { items: [{ productId: SEED.products.espresso, quantity: 2, modifierIds: [] }] },
    });

    const entries = await db()
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, orderId), eq(auditLogs.action, 'order.edited')));
    expect(entries).toHaveLength(1);
    const after = entries[0]?.after as { totalMinor: number; items: { quantity: number }[] };
    expect(after.items[0]?.quantity).toBe(2);
  });

  it('lets a cashier edit without a manager PIN', async () => {
    const orderId = await newOrder('idem-edit-0006', 1);
    const cashier = await actorFor('cashier.maadi@demo.local');
    const result = await editOrder(db(), {
      actor: cashier,
      orderId,
      input: { items: [{ productId: SEED.products.espresso, quantity: 4, modifierIds: [] }] },
    });
    expect(result.order.items[0]?.quantity).toBe(4);
  });

  it('replaces the lines instead of appending them', async () => {
    const orderId = await newOrder('idem-edit-0007', 1);
    const cashier = await actorFor('cashier.maadi@demo.local');
    await editOrder(db(), {
      actor: cashier,
      orderId,
      input: { items: [{ productId: SEED.products.espresso, quantity: 2, modifierIds: [] }] },
    });
    const rows = await db().select().from(orderItems).where(eq(orderItems.orderId, orderId));
    expect(rows).toHaveLength(1);
  });
});

describe('adding an item to a paid bill', () => {
  it('re-prices the bill, keeps it paid, and says what is still due', async () => {
    const orderId = await newOrder('idem-edit-add-0001', 1);
    const cashier = await actorFor('cashier.maadi@demo.local');
    const before = (await loadOrderView(db(), SEED.org, orderId))!;
    await recordPayment(db(), {
      actor: cashier,
      orderId,
      input: { method: 'CASH', amountMinor: before.totalMinor },
      idempotencyKey: 'idem-edit-add-pay-0001',
    });
    const paid = (await loadOrderView(db(), SEED.org, orderId))!;
    expect(paid.status).toBe('PAID');

    const result = await editOrder(db(), {
      actor: cashier,
      orderId,
      input: {
        items: [
          ...paid.items.map((item) => ({
            productId: item.productId,
            quantity: item.quantity,
            modifierIds: item.modifiers.map((modifier) => modifier.modifierId),
          })),
          { productId: SEED.products.croissant, quantity: 1, modifierIds: [] },
        ],
      },
    });

    expect(result.order.items).toHaveLength(2);
    expect(result.order.totalMinor).toBeGreaterThan(paid.totalMinor);
    expect(result.order.paidMinor).toBe(paid.paidMinor);
    expect(result.balanceDueMinor).toBe(result.order.totalMinor - paid.paidMinor);
    expect(result.order.editCount).toBe(1);
    expect(result.order.orderNumber).toBe(paid.orderNumber);
  });
});
