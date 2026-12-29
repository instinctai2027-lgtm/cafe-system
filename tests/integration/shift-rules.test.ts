import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { orders, payments, shifts } from '@/db/schema';
import { DEMO_MANAGER_PIN, SEED } from '@/db/seed-data';
import { AppError } from '@/server/errors';
import { createStaffOrder } from '@/server/services/create-order';
import { loadOrderView } from '@/server/services/order-view';
import { recordPayment } from '@/server/services/payments';
import { closeShift, openShift } from '@/server/services/shifts';
import { actorFor, closeDb, db, openDrawer, seed } from '../helpers/db';

/**
 * The drawer rules.
 *
 * Cash is only money if it lands in a counted drawer, and a drawer only closes
 * once the person closing it has seen what is still owed on the floor.
 */

beforeEach(async () => {
  await seed();
});

async function order(key: string) {
  const waiter = await actorFor('waiter.maadi@demo.local');
  const created = await createStaffOrder(db(), {
    actor: waiter,
    idempotencyKey: `shift-rule-${key}`,
    input: {
      branchId: SEED.branchMaadi,
      tableId: SEED.tables.maadiT2,
      source: 'WAITER',
      serviceType: 'DINE_IN',
      status: 'SUBMITTED',
      items: [{ productId: SEED.products.water, quantity: 1, modifierIds: [] }],
    },
  });
  return created.order.id;
}

async function errorOf(run: () => Promise<unknown>): Promise<AppError> {
  try {
    await run();
  } catch (error) {
    return error as AppError;
  }
  throw new Error('expected the call to be refused');
}

describe('cash needs a drawer', () => {
  it('refuses a cash payment when no shift is open', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const orderId = await order('no-shift');

    const error = await errorOf(() =>
      recordPayment(db(), {
        actor: cashier,
        orderId,
        idempotencyKey: 'shift-rule-cash-noshift',
        input: { method: 'CASH', amountMinor: 500 },
      }),
    );
    expect(error.code).toBe('CONFLICT');

    const rows = await db().select().from(payments).where(eq(payments.orderId, orderId));
    expect(rows).toHaveLength(0);
  });

  it('still records a card payment without a shift, so the bank settles it', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const orderId = await order('card-no-shift');
    const view = (await loadOrderView(db(), SEED.org, orderId))!;

    const paid = await recordPayment(db(), {
      actor: cashier,
      orderId,
      idempotencyKey: 'shift-rule-card-noshift',
      input: { method: 'CARD', amountMinor: view.totalMinor },
    });
    expect(paid.payment.method).toBe('CARD');
    expect(paid.payment.shiftId).toBeNull();
  });

  it('puts cash in the open drawer', async () => {
    const shiftId = await openDrawer();
    const cashier = await actorFor('cashier.maadi@demo.local');
    const orderId = await order('cash-drawer');
    const view = (await loadOrderView(db(), SEED.org, orderId))!;

    const paid = await recordPayment(db(), {
      actor: cashier,
      orderId,
      idempotencyKey: 'shift-rule-cash-drawer',
      input: { method: 'CASH', amountMinor: view.totalMinor },
    });
    expect(paid.payment.shiftId).toBe(shiftId);
  });
});

describe('closing the drawer', () => {
  it('shows the bills that are still open instead of closing over them', async () => {
    const shiftId = await openDrawer();
    const openOrderId = await order('close-open');
    const cashier = await actorFor('cashier.maadi@demo.local');

    const error = await errorOf(() =>
      closeShift(db(), { actor: cashier, shiftId, input: { countedCashMinor: 0 } }),
    );
    expect(error.code).toBe('CONFLICT');
    const detail = (error.details as unknown as { field?: string; openOrders?: { orderId: string }[] }[])[0];
    expect(detail?.field).toBe('openOrders');
    expect(detail?.openOrders?.map((bill) => bill.orderId)).toContain(openOrderId);

    // The shift is still open and the bill was not touched.
    const shiftRow = (await db().select().from(shifts).where(eq(shifts.id, shiftId)))[0];
    expect(shiftRow?.status).toBe('OPEN');
    const orderRow = (await db().select().from(orders).where(eq(orders.id, openOrderId)))[0];
    expect(orderRow?.status).toBe('SUBMITTED');
  });

  it('closes with open bills only when a manager signs for it, and keeps them on the report', async () => {
    const shiftId = await openDrawer();
    const openOrderId = await order('close-ack');
    const cashier = await actorFor('cashier.maadi@demo.local');

    // A reason alone is not enough: the PIN is what makes it a decision.
    let code = '';
    try {
      await closeShift(db(), {
        actor: cashier,
        shiftId,
        input: { countedCashMinor: 0, overrideReason: 'table left at midnight' },
      });
    } catch (error) {
      code = (error as { code?: string }).code ?? '';
    }
    expect(code).toBe('MANAGER_APPROVAL_REQUIRED');

    const closed = await closeShift(db(), {
      actor: cashier,
      shiftId,
      input: {
        countedCashMinor: 0,
        overrideReason: 'table left at midnight',
        managerPin: DEMO_MANAGER_PIN,
      },
    });

    expect(closed.shift.status).toBe('CLOSED');
    expect(closed.zReport.openOrdersAtClose?.map((bill) => bill.orderId)).toContain(openOrderId);
    // The bill is still there for whoever is on the next shift to collect.
    const orderRow = (await db().select().from(orders).where(eq(orders.id, openOrderId)))[0];
    expect(orderRow?.status).toBe('SUBMITTED');
  });

  it('closes a clean drawer without asking about bills', async () => {
    const shiftId = await openDrawer();
    const cashier = await actorFor('cashier.maadi@demo.local');
    const orderId = await order('close-clean');
    const view = (await loadOrderView(db(), SEED.org, orderId))!;
    await recordPayment(db(), {
      actor: cashier,
      orderId,
      idempotencyKey: 'shift-rule-close-clean-pay',
      input: { method: 'CASH', amountMinor: view.totalMinor },
    });

    const closed = await closeShift(db(), {
      actor: cashier,
      shiftId,
      input: { countedCashMinor: view.totalMinor },
    });
    expect(closed.shift.status).toBe('CLOSED');
    expect(closed.zReport.openOrdersAtClose).toBeUndefined();
  });
});
