import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { customers } from '@/db/schema';
import { SEED } from '@/db/seed-data';
import { createCustomer, searchCustomers } from '@/server/services/customers';
import { createStaffOrder } from '@/server/services/create-order';
import { actorFor, closeDb, db, openDrawer, seed } from '../helpers/db';

/**
 * A customer is a name, a number, both, or nobody.
 *
 * The counter meets all four. A visitor who will not leave a number still gets a
 * record; a number on its own is still a customer; and a sale needs none of it.
 * Two customers may both have no number, and a number that is given stays unique.
 */

beforeEach(async () => {
  await seed();
  await openDrawer();
});

afterAll(async () => {
  await closeDb();
});

describe('creating a customer', () => {
  it('takes a name on its own', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const created = await createCustomer(db(), { actor: cashier, name: 'Walk-in Guest' });
    expect(created.name).toBe('Walk-in Guest');
    expect(created.phone).toBeNull();
    expect(created.barcode).toMatch(/^\d{8}$/);
  });

  it('takes a number on its own and both together', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const withPhone = await createCustomer(db(), {
      actor: cashier,
      name: 'Number Only',
      phone: '01234567890',
    });
    expect(withPhone.phone).toBe('+201234567890');

    const both = await createCustomer(db(), {
      actor: cashier,
      name: 'Both',
      phone: '01098765432',
    });
    expect(both.phone).toBe('+201098765432');
  });

  it('allows several customers with no number, and still refuses a duplicate number', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    await createCustomer(db(), { actor: cashier, name: 'First No Number' });
    await createCustomer(db(), { actor: cashier, name: 'Second No Number' });

    const rows = await db().select().from(customers).where(eq(customers.tenantId, SEED.org));
    expect(rows.filter((row) => row.phone === null).length).toBeGreaterThanOrEqual(2);

    await createCustomer(db(), { actor: cashier, name: 'Has Number', phone: '01555555555' });
    let code = '';
    try {
      await createCustomer(db(), { actor: cashier, name: 'Same Number', phone: '01555555555' });
    } catch (error) {
      code = (error as { code?: string }).code ?? '';
    }
    expect(code).toBe('CUSTOMER_EXISTS');
  });

  it('still finds a name-only customer by name', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    await createCustomer(db(), { actor: cashier, name: 'Name Only Guest' });
    const found = await searchCustomers(db(), { actor: cashier, query: 'Name Only' });
    expect(found.map((row) => row.name)).toContain('Name Only Guest');
  });
});

describe('selling to a customer who is only a name', () => {
  it('rings the order with the name on it and no number', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const customer = await createCustomer(db(), { actor: cashier, name: 'Table For One' });

    const created = await createStaffOrder(db(), {
      actor: cashier,
      idempotencyKey: 'name-only-order',
      input: {
        branchId: SEED.branchMaadi,
        tableId: SEED.tables.maadiT2,
        source: 'POS',
        serviceType: 'DINE_IN',
        status: 'SUBMITTED',
        customerId: customer.id,
        items: [{ productId: SEED.products.espresso, quantity: 1, modifierIds: [] }],
      },
    });

    expect(created.order.customerName).toBe('Table For One');
    expect(created.order.totalMinor).toBeGreaterThan(0);
  });
});
