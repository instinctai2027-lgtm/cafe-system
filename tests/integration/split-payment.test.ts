import { and, eq, isNull } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { payments } from '@/db/schema';
import { DEMO_MANAGER_PIN, SEED } from '@/db/seed-data';
import { createStaffOrder } from '@/server/services/create-order';
import { loadOrderView } from '@/server/services/order-view';
import { recordPayment, refundPayment, sumCompletedPayments } from '@/server/services/payments';
import { actorFor, closeDb, db, openDrawer, seed } from '../helpers/db';

/**
 * A bill paid in more than one go, and in more than one way.
 *
 * The backend already takes a payment for any amount up to what is left, so this
 * file pins down the behaviour the till relies on: two payments, two methods, the
 * remainder visible until it is zero, and a refund that points at the payment it
 * came out of rather than at the order as a whole.
 */

beforeEach(async () => {
  await seed();
  await openDrawer();
});

afterAll(async () => {
  await closeDb();
});

async function order(key: string, quantity = 2) {
  const waiter = await actorFor('waiter.maadi@demo.local');
  const created = await createStaffOrder(db(), {
    actor: waiter,
    idempotencyKey: `split-${key}`,
    input: {
      branchId: SEED.branchMaadi,
      tableId: SEED.tables.maadiT2,
      source: 'WAITER',
      serviceType: 'DINE_IN',
      status: 'SUBMITTED',
      items: [{ productId: SEED.products.water, quantity, modifierIds: [] }],
    },
  });
  const cashier = await actorFor('cashier.maadi@demo.local');
  const view = (await loadOrderView(db(), SEED.org, created.order.id))!;
  return { orderId: created.order.id, cashier, totalMinor: view.totalMinor };
}

describe('split payment', () => {
  it('takes part in cash and the rest on card, and closes the bill', async () => {
    const { orderId, cashier, totalMinor } = await order('two-ways');
    const part = Math.floor(totalMinor / 2);

    const first = await recordPayment(db(), {
      actor: cashier,
      orderId,
      idempotencyKey: 'split-part-one',
      input: { method: 'CASH', amountMinor: part, receivedMinor: part },
    });
    expect(first.fullyPaid).toBe(false);
    expect(first.order.dueMinor).toBe(totalMinor - part);
    expect(first.order.status).not.toBe('PAID');

    const second = await recordPayment(db(), {
      actor: cashier,
      orderId,
      idempotencyKey: 'split-part-two',
      input: { method: 'CARD', amountMinor: totalMinor - part },
    });
    expect(second.fullyPaid).toBe(true);
    expect(second.order.status).toBe('PAID');
    expect(second.order.dueMinor).toBe(0);
    expect(await sumCompletedPayments(db(), SEED.org, orderId)).toBe(totalMinor);

    const rows = await db()
      .select()
      .from(payments)
      .where(and(eq(payments.orderId, orderId), isNull(payments.refundOfPaymentId)));
    expect(rows.map((row) => row.method).sort()).toEqual(['CARD', 'CASH']);
  });

  it('refuses the same payment twice when the till double-taps', async () => {
    const { orderId, cashier, totalMinor } = await order('double-tap');
    const part = 500;

    const first = await recordPayment(db(), {
      actor: cashier,
      orderId,
      idempotencyKey: 'split-double',
      input: { method: 'CASH', amountMinor: part },
    });
    const again = await recordPayment(db(), {
      actor: cashier,
      orderId,
      idempotencyKey: 'split-double',
      input: { method: 'CASH', amountMinor: part },
    });

    expect(again.payment.id).toBe(first.payment.id);
    expect(await sumCompletedPayments(db(), SEED.org, orderId)).toBe(part);
    expect(again.order.dueMinor).toBe(totalMinor - part);
  });

  it('refuses a part that is more than what is left', async () => {
    const { orderId, cashier, totalMinor } = await order('over');
    let code = '';
    try {
      await recordPayment(db(), {
        actor: cashier,
        orderId,
        idempotencyKey: 'split-over',
        input: { method: 'CARD', amountMinor: totalMinor + 1 },
      });
    } catch (error) {
      code = (error as { code?: string }).code ?? '';
    }
    expect(code).toBe('PAYMENT_EXCEEDS_BALANCE');
  });

  it('refunds against the payment it came out of, not the order', async () => {
    const { orderId, cashier, totalMinor } = await order('refund-part');
    const part = Math.floor(totalMinor / 2);

    const cash = await recordPayment(db(), {
      actor: cashier,
      orderId,
      idempotencyKey: 'split-refund-cash',
      input: { method: 'CASH', amountMinor: part },
    });
    await recordPayment(db(), {
      actor: cashier,
      orderId,
      idempotencyKey: 'split-refund-card',
      input: { method: 'CARD', amountMinor: totalMinor - part },
    });

    const refund = await refundPayment(db(), {
      actor: cashier,
      paymentId: cash.payment.id,
      idempotencyKey: 'split-refund',
      input: { amountMinor: 200, managerPin: DEMO_MANAGER_PIN, reason: 'part returned' },
    });

    expect(refund.payment.refundOfPaymentId).toBe(cash.payment.id);
    expect(refund.payment.method).toBe('CASH');
    expect(await sumCompletedPayments(db(), SEED.org, orderId)).toBe(totalMinor - 200);
  });
});
