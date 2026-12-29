import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { SEED } from '@/db/seed-data';
import { createStaffOrder } from '@/server/services/create-order';
import { createCustomer, searchCustomers } from '@/server/services/customers';
import { loadOrderView } from '@/server/services/order-view';
import { actorFor, closeDb, db, openDrawer, seed } from '../helpers/db';

/**
 * The walk-in.
 *
 * A customer does not have to exist for a sale to happen, and a visitor's number
 * is not an Egyptian number: the counter has to be able to ring the sale, keep a
 * name, and take a number from anywhere without inventing an account.
 */

beforeEach(async () => {
  await seed();
  await openDrawer();
});

afterAll(async () => {
  await closeDb();
});

describe('a sale with no customer on it', () => {
  it('rings a walk-in with no customer and no phone', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const created = await createStaffOrder(db(), {
      actor: cashier,
      idempotencyKey: 'walkin-1',
      input: {
        branchId: SEED.branchMaadi,
        tableId: SEED.tables.maadiT2,
        source: 'WAITER',
        serviceType: 'DINE_IN',
        status: 'SUBMITTED',
        items: [{ productId: SEED.products.water, quantity: 1, modifierIds: [] }],
      },
    });
    const view = (await loadOrderView(db(), SEED.org, created.order.id))!;
    // No account behind the sale: the order stands on its own lines and total.
    expect(view.customerName ?? null).toBeNull();
    expect(view.totalMinor).toBeGreaterThan(0);
  });
});

describe('a number from somewhere else', () => {
  it('keeps a tourist number as it was given, not as an Egyptian one', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const customer = await createCustomer(db(), {
      actor: cashier,
      name: 'James Whitfield',
      phone: '+44 7700 900123',
    });
    expect(customer.phone).toBe('+447700900123');
  });

  it('finds that customer by the tail of their number', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    await createCustomer(db(), { actor: cashier, name: 'James Whitfield', phone: '+447700900123' });

    const found = await searchCustomers(db(), { actor: cashier, query: '900123' });
    expect(found.map((row) => row.name)).toContain('James Whitfield');
  });

  it('still normalises an Egyptian number the way the rest of the app expects', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const customer = await createCustomer(db(), {
      actor: cashier,
      name: 'عميل مصري',
      phone: '0101 234 5678',
    });
    expect(customer.phone).toBe('+201012345678');
  });

  it('refuses a number it cannot place instead of guessing', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    let code = '';
    try {
      await createCustomer(db(), { actor: cashier, name: 'Someone', phone: '12345' });
    } catch (error) {
      code = (error as { code?: string }).code ?? '';
    }
    expect(code).toBe('CUSTOMER_PHONE_INVALID');
  });
});
