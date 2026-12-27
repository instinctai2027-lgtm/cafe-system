import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { DEMO_MANAGER_PIN, SEED } from '@/db/seed-data';
import { customers, payments, wallets } from '@/db/schema';
import { createStaffOrder } from '@/server/services/create-order';
import { recordPayment, refundPayment, sumCompletedPayments } from '@/server/services/payments';
import { closeShift, openShift } from '@/server/services/shifts';
import { transitionOrder } from '@/server/services/transition-order';
import { db, seed, closeDb, actorFor } from '../helpers/db';

beforeEach(async () => {
  await seed();
});
afterAll(async () => {
  await closeDb();
});

async function order(key: string) {
  const cashier = await actorFor('cashier.maadi@demo.local');
  const created = await createStaffOrder(db(), {
    actor: cashier,
    idempotencyKey: `money-order-${key}`,
    input: {
      branchId: SEED.branchMaadi,
      source: 'POS',
      serviceType: 'TAKEAWAY',
      status: 'SUBMITTED',
      items: [{ productId: SEED.products.water, quantity: 2, modifierIds: [] }],
    },
  });
  return { cashier, order: created.order };
}

const pay = (actor: Awaited<ReturnType<typeof actorFor>>, orderId: string, amountMinor: number, key: string) =>
  recordPayment(db(), { actor, orderId, idempotencyKey: key, input: { method: 'CASH', amountMinor } });

const refund = async (paymentId: string, amountMinor: number, key?: string) =>
  refundPayment(db(), {
    actor: await actorFor('manager.maadi@demo.local'),
    paymentId,
    idempotencyKey: key,
    input: { amountMinor, managerPin: DEMO_MANAGER_PIN },
  });

describe('money integrity', () => {
  it('a full refund nets to zero, not to minus the sale', async () => {
    const { cashier, order: o } = await order('net');
    const paid = await pay(cashier, o.id, o.totalMinor, 'money-pay-net');
    await refund(paid.payment.id, o.totalMinor);
    expect(await sumCompletedPayments(db(), SEED.org, o.id)).toBe(0);
  });

  it('closes the drawer on the float after a sale is fully refunded', async () => {
    const actor = await actorFor('cashier.maadi@demo.local');
    const shift = await openShift(db(), { actor, input: { branchId: SEED.branchMaadi, openingFloatMinor: 10_000 } });
    const { order: o } = await order('drawer');
    const paid = await pay(actor, o.id, o.totalMinor, 'money-pay-drawer');
    await refund(paid.payment.id, o.totalMinor);
    const closed = await closeShift(db(), { actor, shiftId: shift.id, input: { countedCashMinor: 10_000 } });
    expect(closed.zReport.expectedCashMinor).toBe(10_000);
    expect(closed.zReport.netSalesMinor).toBe(0);
  });

  it('takes a later cash refund out of the open drawer, not the closed one', async () => {
    const actor = await actorFor('cashier.maadi@demo.local');
    const first = await openShift(db(), { actor, input: { branchId: SEED.branchMaadi, openingFloatMinor: 0 } });
    const { order: o } = await order('later');
    const paid = await pay(actor, o.id, o.totalMinor, 'money-pay-later');
    await closeShift(db(), { actor, shiftId: first.id, input: { countedCashMinor: o.totalMinor } });
    const second = await openShift(db(), { actor, input: { branchId: SEED.branchMaadi, openingFloatMinor: 10_000 } });
    const result = await refund(paid.payment.id, o.totalMinor);
    expect(result.payment.shiftId).toBe(second.id);
  });

  it('records a retried refund once', async () => {
    const { cashier, order: o } = await order('retry');
    const paid = await pay(cashier, o.id, o.totalMinor, 'money-pay-retry');
    const a = await refund(paid.payment.id, 500, 'money-refund-retry');
    const b = await refund(paid.payment.id, 500, 'money-refund-retry');
    expect(b.payment.id).toBe(a.payment.id);
    expect(await sumCompletedPayments(db(), SEED.org, o.id)).toBe(o.totalMinor - 500);
  });

  it('refuses a payment key that belongs to another order', async () => {
    const { cashier, order: a } = await order('key-a');
    const { order: b } = await order('key-b');
    await pay(cashier, a.id, 100, 'money-pay-shared');
    await expect(pay(cashier, b.id, 100, 'money-pay-shared')).rejects.toMatchObject({ code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  it('returns a refunded wallet payment to the wallet', async () => {
    const { cashier, order: o } = await order('wallet');
    const [customer] = await db().insert(customers).values({ tenantId: SEED.org, fullName: 'Wallet Test', phone: '01099999999' }).returning();
    await db().insert(wallets).values({ tenantId: SEED.org, customerId: customer!.id, balanceMinor: 100_000 });
    const { orders } = await import('@/db/schema');
    await db().update(orders).set({ customerId: customer!.id }).where(eq(orders.id, o.id));
    const paid = await recordPayment(db(), {
      actor: cashier,
      orderId: o.id,
      idempotencyKey: 'money-pay-wallet',
      input: { method: 'WALLET', amountMinor: o.totalMinor },
    });
    await refund(paid.payment.id, o.totalMinor);
    const [wallet] = await db().select().from(wallets).where(eq(wallets.customerId, customer!.id));
    expect(wallet!.balanceMinor).toBe(100_000);
  });

  it('will not cancel an order that still holds money', async () => {
    const { cashier, order: o } = await order('cancel');
    const paid = await pay(cashier, o.id, 100, 'money-pay-cancel');
    const manager = await actorFor('manager.maadi@demo.local');
    const cancel = () =>
      transitionOrder(db(), { actor: manager, orderId: o.id, input: { to: 'CANCELLED', managerPin: DEMO_MANAGER_PIN } });
    await expect(cancel()).rejects.toThrow(/refund/i);
    await refund(paid.payment.id, 100);
    await expect(cancel()).resolves.toMatchObject({ order: { status: 'CANCELLED' } });
    expect((await db().select().from(payments).where(eq(payments.orderId, o.id))).length).toBe(2);
  });
});
