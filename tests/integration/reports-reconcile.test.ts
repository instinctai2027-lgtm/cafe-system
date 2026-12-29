import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { branches } from '@/db/schema';
import { DEMO_MANAGER_PIN, SEED } from '@/db/seed-data';
import { createStaffOrder } from '@/server/services/create-order';
import { applyOrderDiscount } from '@/server/services/discounts';
import { loadOrderView } from '@/server/services/order-view';
import { recordPayment, refundPayment } from '@/server/services/payments';
import { branchReport } from '@/server/services/reports';
import { actorFor, closeDb, db, openDrawer, seed } from '../helpers/db';

/**
 * The report has to agree with the money.
 *
 * Every figure here is read from committed rows: the orders, the payment ledger
 * and the drawers. The point of the test is the reconciliation line - orders,
 * minus what was collected, minus what is still owed, must be zero - and that a
 * refund shows as money going out rather than as a negative sale.
 */

beforeEach(async () => {
  await seed();
  await openDrawer();
  await db()
    .update(branches)
    .set({ taxRateBp: 1_400, serviceChargeBp: 1_200 })
    .where(eq(branches.id, SEED.branchMaadi));
});

afterAll(async () => {
  await closeDb();
});

async function sentOrder(key: string, quantity = 2) {
  const waiter = await actorFor('waiter.maadi@demo.local');
  const created = await createStaffOrder(db(), {
    actor: waiter,
    idempotencyKey: `report-${key}`,
    input: {
      branchId: SEED.branchMaadi,
      tableId: SEED.tables.maadiT2,
      source: 'WAITER',
      serviceType: 'DINE_IN',
      status: 'SUBMITTED',
      items: [{ productId: SEED.products.espresso, quantity, modifierIds: [] }],
    },
  });
  const cashier = await actorFor('cashier.maadi@demo.local');
  const view = (await loadOrderView(db(), SEED.org, created.order.id))!;
  return { orderId: created.order.id, cashier, view };
}

async function pay(key: string, orderId: string, amountMinor: number) {
  const cashier = await actorFor('cashier.maadi@demo.local');
  const paid = await recordPayment(db(), {
    actor: cashier,
    orderId,
    idempotencyKey: `report-${key}-pay`,
    input: { method: 'CASH', amountMinor },
  });
  return paid.payment.id;
}

describe('the report reconciles with the ledger', () => {
  it('adds up to zero: orders, collected, outstanding', async () => {
    const { orderId, cashier } = await sentOrder('one');
    const discounted = await applyOrderDiscount(db(), {
      actor: cashier,
      orderId,
      kind: 'PERCENT',
      value: 1000,
      reason: 'regular',
      managerPin: DEMO_MANAGER_PIN,
    });
    await pay('one', orderId, discounted.totalMinor);

    const manager = await actorFor('manager.maadi@demo.local');
    const report = await branchReport(db(), { actor: manager, branchId: SEED.branchMaadi, days: 1 });

    expect(report.summary.reconciliationMinor).toBe(0);
    expect(report.summary.taxMinor).toBeGreaterThan(0);
    expect(report.summary.serviceChargeMinor).toBeGreaterThan(0);
    expect(report.summary.collectedMinor).toBeGreaterThan(0);
    // Gross is before the discount, net is after it: the discount is visible, not
    // folded into the sale.
    expect(report.summary.grossMinor).toBeGreaterThan(report.summary.netMinor);
  });

  it('shows a refund as money going out, not as a sale', async () => {
    const { orderId, cashier, view } = await sentOrder('refund');
    const paymentId = await pay('refund', orderId, view.totalMinor);
    await refundPayment(db(), {
      actor: cashier,
      paymentId,
      input: { amountMinor: 500, managerPin: DEMO_MANAGER_PIN, reason: 'one sent back' },
    });

    const manager = await actorFor('manager.maadi@demo.local');
    const report = await branchReport(db(), { actor: manager, branchId: SEED.branchMaadi, days: 1 });

    expect(report.summary.refundMinor).toBe(500);
    expect(report.summary.collectedMinor).toBe(view.totalMinor - 500);
    expect(report.summary.netMinor).toBe(view.totalMinor - 500);
    expect(report.summary.reconciliationMinor).toBe(0);
    // The payment mix counts what came in per method and never a negative line.
    expect(report.paymentMix.every((row) => row.amountMinor >= 0)).toBe(true);
    expect(orderId).toBeTruthy();
  });

  it('carries the period before it for the comparison line', async () => {
    const sent = await sentOrder('compare');
    await pay('compare', sent.orderId, sent.view.totalMinor);
    const manager = await actorFor('manager.maadi@demo.local');
    const report = await branchReport(db(), { actor: manager, branchId: SEED.branchMaadi, days: 1 });
    // Nothing sold in the window before this one, so there is nothing to compare
    // against - and that is stated as null rather than as a zero.
    expect(report.previous).toBeNull();
  });
});
