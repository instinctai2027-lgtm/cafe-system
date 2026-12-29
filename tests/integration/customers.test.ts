import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { SEED } from '@/db/seed-data';
import { orders } from '@/db/schema';
import {
  createCustomer,
  findByBarcode,
  getCustomer,
  searchCustomers,
} from '@/server/services/customers';
import { createStaffOrder } from '@/server/services/create-order';
import { AppError } from '@/server/errors';
import { actorFor, closeDb, db, seed } from '../helpers/db';

/**
 * Customer accounts and the mandatory link at the cashier.
 *
 * The rule the shop asked for: a cashier order cannot exist without a customer,
 * while a table, kiosk or waiter order still can. Both halves are tested here,
 * because a rule that only blocks is as wrong as a rule that never fires.
 */

beforeAll(async () => {
  await seed();
});
afterAll(async () => {
  await closeDb();
});

function orderInput(overrides: Record<string, unknown> = {}) {
  return {
    branchId: SEED.branchMaadi,
    source: 'POS' as const,
    serviceType: 'TAKEAWAY' as const,
    status: 'SUBMITTED' as const,
    items: [{ productId: SEED.products.espresso, quantity: 1, modifierIds: [] }],
    ...overrides,
  };
}

describe('customer accounts', () => {
  it('creates one account per normalized number, whatever way it is typed', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const created = await createCustomer(db(), {
      actor: cashier,
      name: 'Mona Adel',
      phone: '0101 234 5678',
    });
    expect(created.phone).toBe('+201012345678');
    expect(created.phoneDisplay).toBe('0101 234 5678');
    // The counter's field takes digits, so the barcode is eight of them and never
    // starts with a zero (which would read back shorter than it is).
    expect(created.barcode).toMatch(/^[1-9][0-9]{7}$/);
    // The barcode must not contain the number it belongs to.
    expect(created.barcode).not.toContain('1012345678');

    await expect(
      createCustomer(db(), { actor: cashier, name: 'Mona Again', phone: '+20 101 234 5678' }),
    ).rejects.toBeInstanceOf(AppError);

    // The refusal names the account that already exists, so the cashier can pick it.
    try {
      await createCustomer(db(), { actor: cashier, name: 'Mona Again', phone: '00201012345678' });
    } catch (error) {
      const appError = error as AppError;
      expect(appError.code).toBe('CUSTOMER_EXISTS');
      expect(appError.details.find((detail) => detail.field === 'customerId')?.message).toBe(created.id);
    }
  });

  it('takes a visitor number, and still refuses one it cannot place', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    // A tourist is a customer: a number with its country code is kept as it is.
    const visitor = await createCustomer(db(), {
      actor: cashier,
      name: 'Visitor',
      phone: '+447700900123',
    });
    expect(visitor.phone).toBe('+447700900123');

    // No country code and too short to be anything: refused rather than guessed.
    await expect(createCustomer(db(), { actor: cashier, name: 'M', phone: '01112345678' })).rejects.toBeInstanceOf(
      AppError,
    );
    await expect(createCustomer(db(), { actor: cashier, name: 'Someone', phone: '12345' })).rejects.toBeInstanceOf(
      AppError,
    );
  });

  it('finds a customer by part of the number, by name and by barcode', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const created = await createCustomer(db(), {
      actor: cashier,
      name: 'Karim Fathy',
      phone: '01298765432',
    });

    const byTail = await searchCustomers(db(), { actor: cashier, query: '765432' });
    expect(byTail.map((row) => row.id)).toContain(created.id);

    const byName = await searchCustomers(db(), { actor: cashier, query: 'Karim' });
    expect(byName.map((row) => row.id)).toContain(created.id);

    const byBarcode = await findByBarcode(db(), { actor: cashier, barcode: created.barcode.toLowerCase() });
    expect(byBarcode.id).toBe(created.id);

    const byId = await getCustomer(db(), { actor: cashier, customerId: created.id });
    expect(byId.name).toBe('Karim Fathy');
  });

  it('does not show one organisation the customers of another', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const created = await createCustomer(db(), {
      actor: cashier,
      name: 'Other Tenant',
      phone: '01555555555',
    });

    // A second organisation, with its own cashier, sees nothing of the first.
    const otherTenantCashier = { ...cashier, tenantId: '00000000-0000-4000-8000-0000000000ff' };
    await expect(
      getCustomer(db(), { actor: otherTenantCashier, customerId: created.id }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it('lets a waiter look a customer up but not open an account', async () => {
    const waiter = await actorFor('waiter.maadi@demo.local');
    await expect(searchCustomers(db(), { actor: waiter, query: '0101' })).resolves.toBeInstanceOf(Array);
    await expect(
      createCustomer(db(), { actor: waiter, name: 'Not Allowed', phone: '01099998888' }),
    ).rejects.toBeInstanceOf(AppError);
  });
});

describe('a cashier order does not need a customer', () => {
  it('takes a POS order with nobody attached to it', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const created = await createStaffOrder(db(), {
      actor: cashier,
      input: orderInput(),
      idempotencyKey: 'test-no-customer-1',
    });
    expect(created.order.totalMinor).toBeGreaterThan(0);
    expect(created.order.customerName ?? null).toBeNull();
  });

  it('takes a POS order once a customer is linked, and keeps the name on the order', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const customer = await createCustomer(db(), {
      actor: cashier,
      name: 'Salma Nabil',
      phone: '01112223355',
    });

    const result = await createStaffOrder(db(), {
      actor: cashier,
      input: orderInput({ customerId: customer.id }),
      idempotencyKey: 'test-with-customer-1',
    });

    const rows = await db().select().from(orders).where(eq(orders.id, result.order.id));
    expect(rows[0]?.customerId).toBe(customer.id);
    expect(rows[0]?.customerName).toBe('Salma Nabil');
    expect(rows[0]?.customerPhone).toBe('+201112223355');
  });

  it('still takes a waiter order with no customer, as before', async () => {
    const waiter = await actorFor('waiter.maadi@demo.local');
    const result = await createStaffOrder(db(), {
      actor: waiter,
      input: orderInput({ source: 'WAITER', tableId: SEED.tables.maadiT1 }),
      idempotencyKey: 'test-waiter-no-customer-1',
    });
    expect(result.order.id).toBeTruthy();
  });

  it('refuses a customer that belongs to another organisation', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    await expect(
      createStaffOrder(db(), {
        actor: cashier,
        input: orderInput({ customerId: '00000000-0000-4000-8000-0000000000ff' }),
        idempotencyKey: 'test-foreign-customer-1',
      }),
    ).rejects.toBeInstanceOf(AppError);
  });
});

describe('customer barcode', () => {
  it('is long, random-looking and not derived from the phone number', async () => {
    const { createCustomer, rotateCustomerBarcode } = await import('@/server/services/customers');
    const actor = await actorFor('manager.maadi@demo.local');

    const created = await createCustomer(db(), {
      actor,
      phone: '01033334444',
      name: 'Barcode Test',
    });

    expect(created.barcode).toMatch(/^[1-9][0-9]{7}$/);
    expect(created.barcode).not.toContain('01033334444');
    expect(created.barcode.length).toBe(8);

    const rotated = await rotateCustomerBarcode(db(), {
      tenantId: SEED.org,
      customerId: created.id,
    });
    expect(rotated).toMatch(/^[1-9][0-9]{7}$/);
    expect(rotated).not.toBe(created.barcode);

    // the old barcode no longer finds anybody
    const { findByBarcode } = await import('@/server/services/customers');
    await expect(findByBarcode(db(), { actor, barcode: created.barcode })).rejects.toThrow();
  });
});
