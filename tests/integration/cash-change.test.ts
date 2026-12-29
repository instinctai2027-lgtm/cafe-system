import { beforeEach, describe, expect, it, afterAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { auditLogs } from '@/db/schema';
import { SEED } from '@/db/seed-data';
import { AppError } from '@/server/errors';
import { createStaffOrder } from '@/server/services/create-order';
import { loadOrderView } from '@/server/services/order-view';
import { recordPayment } from '@/server/services/payments';
import { actorFor, closeDb, db, openDrawer, seed } from '../helpers/db';

/**
 * Cash handed over, and the change that comes back.
 *
 * The payment recorded is the amount owed, never the note the customer handed
 * over: a 200 note for a 100 bill is a 100 sale and a 100 back, and a drawer that
 * books the note as a sale ends the day over by 100.
 */

beforeEach(async () => {
  await seed();
  await openDrawer();
});

afterAll(async () => {
  await closeDb();
});

async function order(key: string) {
  const waiter = await actorFor('waiter.maadi@demo.local');
  const created = await createStaffOrder(db(), {
    actor: waiter,
    idempotencyKey: `change-${key}`,
    input: {
      branchId: SEED.branchMaadi,
      tableId: SEED.tables.maadiT2,
      source: 'WAITER',
      serviceType: 'DINE_IN',
      status: 'SUBMITTED',
      items: [{ productId: SEED.products.water, quantity: 1, modifierIds: [] }],
    },
  });
  const cashier = await actorFor('cashier.maadi@demo.local');
  const view = (await loadOrderView(db(), SEED.org, created.order.id))!;
  return { orderId: created.order.id, cashier, totalMinor: view.totalMinor };
}

describe('cash received and change given', () => {
  it('records the amount owed and returns the change', async () => {
    const { orderId, cashier, totalMinor } = await order('change');
    const handed = totalMinor + 1_500;

    const paid = await recordPayment(db(), {
      actor: cashier,
      orderId,
      idempotencyKey: 'change-pay',
      input: { method: 'CASH', amountMinor: totalMinor, receivedMinor: handed },
    });

    expect(paid.payment.amountMinor).toBe(totalMinor);
    expect(paid.changeMinor).toBe(1_500);
    expect(paid.order.dueMinor).toBe(0);

    // The drawer keeps the sale, and the audit trail says what was handed over.
    const entry = (
      await db().select().from(auditLogs).where(eq(auditLogs.entityId, paid.payment.id))
    )[0];
    const after = entry?.after as { receivedMinor?: number; changeMinor?: number } | undefined;
    expect(after?.receivedMinor).toBe(handed);
    expect(after?.changeMinor).toBe(1_500);
  });

  it('refuses a short amount instead of calling the bill settled', async () => {
    const { orderId, cashier, totalMinor } = await order('short');

    let code = '';
    try {
      await recordPayment(db(), {
        actor: cashier,
        orderId,
        idempotencyKey: 'change-short',
        input: { method: 'CASH', amountMinor: totalMinor, receivedMinor: totalMinor - 100 },
      });
    } catch (error) {
      code = (error as AppError).code;
    }
    expect(code).toBe('VALIDATION_ERROR');

    const view = (await loadOrderView(db(), SEED.org, orderId))!;
    expect(view.paidMinor).toBe(0);
    expect(view.status).not.toBe('PAID');
  });

  it('does not invent a change figure when nothing was handed over', async () => {
    const { orderId, cashier, totalMinor } = await order('exact');
    const paid = await recordPayment(db(), {
      actor: cashier,
      orderId,
      idempotencyKey: 'change-exact',
      input: { method: 'CASH', amountMinor: totalMinor },
    });
    expect(paid.changeMinor).toBe(0);
    expect(paid.payment.amountMinor).toBe(totalMinor);
  });

  it('refuses an amount handed over on a card payment', async () => {
    const { orderId, cashier, totalMinor } = await order('card');
    let code = '';
    try {
      await recordPayment(db(), {
        actor: cashier,
        orderId,
        idempotencyKey: 'change-card',
        input: { method: 'CARD', amountMinor: totalMinor, receivedMinor: totalMinor + 100 },
      });
    } catch (error) {
      code = (error as AppError).code;
    }
    expect(code).toBe('VALIDATION_ERROR');
  });
});
