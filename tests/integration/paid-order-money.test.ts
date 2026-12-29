import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLogs, payments } from '@/db/schema';
import { DEMO_MANAGER_PIN, SEED } from '@/db/seed-data';
import { AppError } from '@/server/errors';
import { createStaffOrder } from '@/server/services/create-order';
import { editOrder } from '@/server/services/edit-order';
import { loadOrderView } from '@/server/services/order-view';
import { listOrdersForActor } from '@/server/services/orders-read';
import { recordPayment, sumCompletedPayments } from '@/server/services/payments';
import { actorFor, closeDb, db, openDrawer, seed } from '../helpers/db';

/**
 * The money on an order that was already settled.
 *
 * Two holes this file pins down:
 *   1. A paid bill that grows takes the difference as a second, separate payment.
 *      Before, the order sat PAID with a balance nothing could collect, so the
 *      extra coffee was never in the day's takings.
 *   2. A paid bill that shrinks gives money back, and money leaving the drawer
 *      needs a manager's approval on the server - not a hidden button.
 */

beforeAll(async () => {
  await seed();
  await openDrawer();
});
afterAll(async () => {
  await closeDb();
});

async function submittedOrder(key: string, quantity: number): Promise<string> {
  const waiter = await actorFor('waiter.maadi@demo.local');
  const created = await createStaffOrder(db(), {
    actor: waiter,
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

async function paidOrder(key: string, quantity: number) {
  const orderId = await submittedOrder(key, quantity);
  const cashier = await actorFor('cashier.maadi@demo.local');
  const view = (await loadOrderView(db(), SEED.org, orderId))!;
  const paid = await recordPayment(db(), {
    actor: cashier,
    orderId,
    idempotencyKey: `${key}-pay`,
    input: { method: 'CASH', amountMinor: view.totalMinor },
  });
  return { orderId, cashier, totalMinor: view.totalMinor, paymentId: paid.payment.id };
}

async function errorCode(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return (error as AppError).code;
  }
  throw new Error('expected the call to be refused');
}

describe('a paid order that grows', () => {
  it('collects the difference as a second payment and leaves the first untouched', async () => {
    const { orderId, cashier, totalMinor, paymentId } = await paidOrder('idem-money-grow', 1);

    const grown = await editOrder(db(), {
      actor: cashier,
      orderId,
      input: { items: [{ productId: SEED.products.espresso, quantity: 2, modifierIds: [] }] },
    });
    const dueMinor = grown.balanceDueMinor;
    expect(dueMinor).toBeGreaterThan(0);

    const settled = await recordPayment(db(), {
      actor: cashier,
      orderId,
      idempotencyKey: 'idem-money-grow-supplement',
      input: { method: 'CASH', amountMinor: dueMinor },
    });

    expect(settled.fullyPaid).toBe(true);
    expect(settled.order.status).toBe('PAID');
    expect(settled.order.dueMinor).toBe(0);
    expect(await sumCompletedPayments(db(), SEED.org, orderId)).toBe(grown.order.totalMinor);

    const rows = await db()
      .select()
      .from(payments)
      .where(and(eq(payments.orderId, orderId), isNull(payments.refundOfPaymentId)));
    expect(rows).toHaveLength(2);
    // The original payment keeps its amount: the sale is amended, not rewritten.
    expect(rows.find((row) => row.id === paymentId)?.amountMinor).toBe(totalMinor);
    expect(rows.reduce((sum, row) => sum + row.amountMinor, 0)).toBe(grown.order.totalMinor);
  });

  it('refuses to take more than the difference that is owed', async () => {
    const { orderId, cashier } = await paidOrder('idem-money-grow-over', 1);
    const grown = await editOrder(db(), {
      actor: cashier,
      orderId,
      input: { items: [{ productId: SEED.products.espresso, quantity: 2, modifierIds: [] }] },
    });

    expect(
      await errorCode(() =>
        recordPayment(db(), {
          actor: cashier,
          orderId,
          idempotencyKey: 'idem-money-grow-over-supplement',
          input: { method: 'CASH', amountMinor: grown.balanceDueMinor + 100 },
        }),
      ),
    ).toBe('PAYMENT_EXCEEDS_BALANCE');
  });

  it('refuses a payment on a paid order with nothing outstanding', async () => {
    const { orderId, cashier } = await paidOrder('idem-money-settled', 1);

    expect(
      await errorCode(() =>
        recordPayment(db(), {
          actor: cashier,
          orderId,
          idempotencyKey: 'idem-money-settled-extra',
          input: { method: 'CASH', amountMinor: 100 },
        }),
      ),
    ).toBe('ORDER_NOT_PAYABLE');
  });
});

describe('a paid order that shrinks', () => {
  it('refuses to give money back without a manager PIN', async () => {
    const { orderId, cashier, totalMinor } = await paidOrder('idem-money-shrink-nopin', 3);

    expect(
      await errorCode(() =>
        editOrder(db(), {
          actor: cashier,
          orderId,
          input: { items: [{ productId: SEED.products.espresso, quantity: 1, modifierIds: [] }] },
        }),
      ),
    ).toBe('MANAGER_APPROVAL_REQUIRED');

    // Nothing moved: the bill, the items and the payments are as they were.
    const view = (await loadOrderView(db(), SEED.org, orderId))!;
    expect(view.totalMinor).toBe(totalMinor);
    expect(view.items[0]?.quantity).toBe(3);
    const refunds = await db()
      .select()
      .from(payments)
      .where(and(eq(payments.orderId, orderId), isNotNull(payments.refundOfPaymentId)));
    expect(refunds).toHaveLength(0);
  });

  it('refuses a PIN that no manager of this branch holds', async () => {
    const { orderId, cashier } = await paidOrder('idem-money-shrink-badpin', 3);

    expect(
      await errorCode(() =>
        editOrder(db(), {
          actor: cashier,
          orderId,
          input: {
            items: [{ productId: SEED.products.espresso, quantity: 1, modifierIds: [] }],
            managerPin: '9999',
          },
        }),
      ),
    ).toBe('MANAGER_APPROVAL_REQUIRED');
  });

  it('gives the difference back once a manager approves it, and says who approved', async () => {
    const { orderId, cashier, totalMinor } = await paidOrder('idem-money-shrink-pin', 3);

    const result = await editOrder(db(), {
      actor: cashier,
      orderId,
      input: {
        items: [{ productId: SEED.products.espresso, quantity: 1, modifierIds: [] }],
        managerPin: DEMO_MANAGER_PIN,
        refundReason: 'customer sent one back',
      },
    });

    const expectedRefund = totalMinor - result.order.totalMinor;
    expect(result.refundedMinor).toBe(expectedRefund);
    expect(result.order.paidMinor).toBe(result.order.totalMinor);
    expect(result.order.dueMinor).toBe(0);
    expect(await sumCompletedPayments(db(), SEED.org, orderId)).toBe(result.order.totalMinor);

    const entries = await db()
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, orderId), eq(auditLogs.action, 'order.edited')));
    const metadata = entries[0]?.metadata as {
      refundApprovedBy: string | null;
      refundReason: string | null;
      refundedMinor: number;
    };
    expect(metadata.refundedMinor).toBe(expectedRefund);
    expect(metadata.refundApprovedBy).toBeTruthy();
    expect(metadata.refundReason).toBe('customer sent one back');
  });

  it('does not refund twice when the same edit is sent again', async () => {
    const { orderId, cashier } = await paidOrder('idem-money-shrink-retry', 3);
    const input = {
      items: [{ productId: SEED.products.espresso, quantity: 1, modifierIds: [] }],
      managerPin: DEMO_MANAGER_PIN,
    };

    const first = await editOrder(db(), { actor: cashier, orderId, input });
    const second = await editOrder(db(), { actor: cashier, orderId, input });

    expect(first.refundedMinor).toBeGreaterThan(0);
    expect(second.refundedMinor).toBe(0);
    expect(await sumCompletedPayments(db(), SEED.org, orderId)).toBe(second.order.totalMinor);

    const refunds = await db()
      .select()
      .from(payments)
      .where(and(eq(payments.orderId, orderId), isNotNull(payments.refundOfPaymentId)));
    expect(refunds).toHaveLength(1);
    expect(refunds[0]?.amountMinor).toBe(first.refundedMinor);
  });

  it('keeps a paid bill that still owes money on the till list', async () => {
    const { orderId, cashier } = await paidOrder('idem-money-list', 1);
    const grown = await editOrder(db(), {
      actor: cashier,
      orderId,
      input: { items: [{ productId: SEED.products.espresso, quantity: 2, modifierIds: [] }] },
    });
    expect(grown.balanceDueMinor).toBeGreaterThan(0);

    const listed = await listOrdersForActor(db(), {
      actor: cashier,
      query: {
        branchId: SEED.branchMaadi,
        statuses: ['SUBMITTED', 'IN_PREP', 'READY', 'SERVED', 'PAID'],
        outstandingOnly: true,
        limit: 100,
      },
    });
    expect(listed.orders.map((order) => order.id)).toContain(orderId);

    // A settled order is not on the collect list, even though its status is PAID.
    const settled = await paidOrder('idem-money-list-settled', 1);
    const after = await listOrdersForActor(db(), {
      actor: cashier,
      query: {
        branchId: SEED.branchMaadi,
        statuses: ['PAID'],
        outstandingOnly: true,
        limit: 100,
      },
    });
    expect(after.orders.map((order) => order.id)).not.toContain(settled.orderId);
  });
});
