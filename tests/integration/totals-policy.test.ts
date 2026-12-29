import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { branches } from '@/db/schema';
import { DEMO_MANAGER_PIN, SEED } from '@/db/seed-data';
import { createStaffOrder } from '@/server/services/create-order';
import { applyItemDiscount } from '@/server/services/item-discounts';
import { applyOrderDiscount, removeOrderDiscount } from '@/server/services/discounts';
import { loadOrderView } from '@/server/services/order-view';
import { computeOrderTotals } from '@/server/services/pricing';
import { actorFor, closeDb, db, openDrawer, seed } from '../helpers/db';

/**
 * One rule for the bill.
 *
 * The discount comes off the subtotal first, and tax and service are charged on
 * what is left. Before, a discounted bill kept the tax and service of the full
 * subtotal, so the customer paid tax on money they never handed over and the
 * receipt, the Z report and the accountant's export all carried the inflated
 * figure.
 */

let taxRateBp = 0;
let serviceChargeBp = 0;

beforeEach(async () => {
  await seed();
  await openDrawer();
  // A branch with real rates, so the tax and service lines are not zero and the
  // arithmetic is actually exercised. Seeded rates are 0 in the demo branch.
  await db()
    .update(branches)
    .set({ taxRateBp: 1_400, serviceChargeBp: 1_200 })
    .where(eq(branches.id, SEED.branchMaadi));
  const row = (
    await db()
      .select({ taxRateBp: branches.taxRateBp, serviceChargeBp: branches.serviceChargeBp })
      .from(branches)
      .where(eq(branches.id, SEED.branchMaadi))
  )[0];
  taxRateBp = row?.taxRateBp ?? 0;
  serviceChargeBp = row?.serviceChargeBp ?? 0;
});


afterAll(async () => {
  await closeDb();
});

async function order(key: string, quantity = 2): Promise<string> {
  const waiter = await actorFor('waiter.maadi@demo.local');
  const created = await createStaffOrder(db(), {
    actor: waiter,
    idempotencyKey: `totals-${key}`,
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

function expected(subtotalMinor: number, discountMinor: number) {
  return computeOrderTotals({ subtotalMinor, discountMinor, taxRateBp, serviceChargeBp });
}

describe('the bill adds up the same way everywhere', () => {
  it('charges tax and service on the net after an order discount', async () => {
    const orderId = await order('order-discount');
    const cashier = await actorFor('cashier.maadi@demo.local');
    const before = (await loadOrderView(db(), SEED.org, orderId))!;

    const discounted = await applyOrderDiscount(db(), {
      actor: cashier,
      orderId,
      kind: 'PERCENT',
      value: 1000,
      reason: 'staff meal',
      managerPin: DEMO_MANAGER_PIN,
    });

    const expectedTotals = expected(before.subtotalMinor, discounted.discountMinor);
    expect(discounted.discountMinor).toBeGreaterThan(0);
    expect(discounted.taxMinor).toBe(expectedTotals.taxMinor);
    expect(discounted.serviceChargeMinor).toBe(expectedTotals.serviceChargeMinor);
    expect(discounted.totalMinor).toBe(expectedTotals.totalMinor);
    // The tax line follows the money, so it is smaller than it was on the gross.
    expect(before.taxMinor).toBeGreaterThan(0);
    expect(discounted.taxMinor).toBeLessThan(before.taxMinor);
    expect(discounted.totalMinor).toBeLessThan(before.totalMinor);
  });

  it('keeps the same rule for a discount on a single line', async () => {
    const orderId = await order('item-discount');
    const cashier = await actorFor('cashier.maadi@demo.local');
    const before = (await loadOrderView(db(), SEED.org, orderId))!;
    const itemId = before.items[0]!.id;

    const after = await applyItemDiscount(db(), {
      actor: cashier,
      orderId,
      itemId,
      kind: 'AMOUNT',
      value: 500,
      reason: 'cold coffee',
      managerPin: DEMO_MANAGER_PIN,
    });

    const expectedTotals = expected(after.subtotalMinor, after.discountMinor);
    expect(after.taxMinor).toBe(expectedTotals.taxMinor);
    expect(after.serviceChargeMinor).toBe(expectedTotals.serviceChargeMinor);
    expect(after.totalMinor).toBe(expectedTotals.totalMinor);
  });

  it('puts the bill back exactly as it was when the discount is removed', async () => {
    const orderId = await order('remove');
    const cashier = await actorFor('cashier.maadi@demo.local');
    const before = (await loadOrderView(db(), SEED.org, orderId))!;

    await applyOrderDiscount(db(), {
      actor: cashier,
      orderId,
      kind: 'PERCENT',
      value: 1500,
      reason: 'promo',
      managerPin: DEMO_MANAGER_PIN,
    });
    const restored = await removeOrderDiscount(db(), {
      actor: cashier,
      orderId,
      managerPin: DEMO_MANAGER_PIN,
    });

    expect(restored.discountMinor).toBe(0);
    expect(restored.taxMinor).toBe(before.taxMinor);
    expect(restored.serviceChargeMinor).toBe(before.serviceChargeMinor);
    expect(restored.totalMinor).toBe(before.totalMinor);
  });

  it('never lets a discount push a bill below zero', () => {
    const totals = computeOrderTotals({
      subtotalMinor: 1_000,
      discountMinor: 5_000,
      taxRateBp,
      serviceChargeBp,
    });
    expect(totals.discountMinor).toBe(1_000);
    expect(totals.totalMinor).toBe(0);
  });

  it('prices a plain order with the same function it uses for a discounted one', async () => {
    const orderId = await order('plain');
    const view = (await loadOrderView(db(), SEED.org, orderId))!;
    const expectedTotals = expected(view.subtotalMinor, 0);
    expect(view.taxMinor).toBe(expectedTotals.taxMinor);
    expect(view.serviceChargeMinor).toBe(expectedTotals.serviceChargeMinor);
    expect(view.totalMinor).toBe(expectedTotals.totalMinor);
  });
});
