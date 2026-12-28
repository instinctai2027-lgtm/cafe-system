import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';

import { branches, customers } from '@/db/schema';
import { SEED } from '@/db/seed-data';
import { createWebsiteOrder } from '@/server/services/create-order';
import { checkoutCustomerOrder } from '@/server/services/customer-checkout';
import { addPoints, creditWallet } from '@/server/services/customer-ledger';
import { closeDb, db, seed } from '../helpers/db';

/**
 * Paying on the customer's own page: cash at the counter, the wallet, the card
 * placeholder, and points coming off the bill.
 */

let customerId = '';

beforeAll(async () => {
  await seed();
  const rows = await db()
    .insert(customers)
    .values({ tenantId: SEED.org, phone: '+201011112222', name: 'هدى', barcode: 'CCHECKOUT000000001' })
    .returning({ id: customers.id });
  customerId = rows[0]!.id;

  // Points need a value and a cap: the seed leaves them at zero.
  await db()
    .update(branches)
    .set({ loyaltyPointValueMinor: 100, loyaltyMaxRedeemBp: 5000 })
    .where(eq(branches.id, SEED.branchMaadi));
});

afterAll(async () => {
  await closeDb();
});

async function newOrder(key: string, quantity = 1): Promise<{ id: string; totalMinor: number }> {
  const created = await createWebsiteOrder(db(), {
    tenantId: SEED.org,
    customerId,
    branchId: SEED.branchMaadi,
    idempotencyKey: key,
    input: {
      branchId: SEED.branchMaadi,
      source: 'WEBSITE',
      serviceType: 'TAKEAWAY',
      status: 'SUBMITTED',
      paymentMethod: 'CASH',
      items: [{ productId: SEED.products.espresso, quantity, modifierIds: [] }],
    },
  });
  return { id: created.order.id, totalMinor: created.order.totalMinor };
}

describe('paying on the customer page', () => {
  it('takes the money from the wallet and marks the order paid', async () => {
    await creditWallet(db(), { tenantId: SEED.org, customerId, amountMinor: 50_000, kind: 'TOPUP' });
    const order = await newOrder('idem-checkout-0001');

    const result = await checkoutCustomerOrder(db(), {
      tenantId: SEED.org,
      customerId,
      orderId: order.id,
      paymentMethod: 'WALLET',
    });

    expect(result.settled).toBe(true);
    expect(result.order.paidMinor).toBe(order.totalMinor);
    expect(result.order.status).toBe('PAID');
    expect(result.dueMinor).toBe(0);
  });

  it('leaves a cash order unpaid and due at the counter', async () => {
    const order = await newOrder('idem-checkout-0002');
    const result = await checkoutCustomerOrder(db(), {
      tenantId: SEED.org,
      customerId,
      orderId: order.id,
      paymentMethod: 'CASH',
    });
    expect(result.settled).toBe(false);
    expect(result.paidMinor).toBe(0);
    expect(result.dueMinor).toBe(order.totalMinor);
    expect(result.order.status).toBe('SUBMITTED');
  });

  it('treats the card as a placeholder: nothing is charged here', async () => {
    const order = await newOrder('idem-checkout-0003');
    const result = await checkoutCustomerOrder(db(), {
      tenantId: SEED.org,
      customerId,
      orderId: order.id,
      paymentMethod: 'CARD',
    });
    expect(result.paymentMethod).toBe('CARD');
    expect(result.settled).toBe(false);
    expect(result.dueMinor).toBe(order.totalMinor);
  });

  it('takes points off the bill inside the branch cap', async () => {
    const order = await newOrder('idem-checkout-0004');
    await addPoints(db(), { tenantId: SEED.org, customerId, points: 100, kind: 'EARN' });

    const result = await checkoutCustomerOrder(db(), {
      tenantId: SEED.org,
      customerId,
      orderId: order.id,
      paymentMethod: 'CASH',
      pointsToRedeem: 100,
    });

    // 100 points at 1.00 each is more than half the bill, so the cap decides.
    expect(result.pointsUsed).toBeGreaterThan(0);
    expect(result.discountMinor).toBeGreaterThan(0);
    expect(result.discountMinor).toBeLessThanOrEqual(Math.floor((order.totalMinor * 5000) / 10_000));
    expect(result.order.totalMinor).toBe(order.totalMinor - result.discountMinor);
  });

  it('refuses to pay an order that belongs to somebody else', async () => {
    const order = await newOrder('idem-checkout-0005');
    await expect(
      checkoutCustomerOrder(db(), {
        tenantId: SEED.org,
        customerId: '00000000-0000-4000-8000-0000000000ff',
        orderId: order.id,
        paymentMethod: 'WALLET',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
