import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { SEED } from '@/db/seed-data';
import { auditLogs, inventoryLedger, outboxEvents, products } from '@/db/schema';
import { createStaffOrder } from '@/server/services/create-order';
import { AppError } from '@/server/errors';
import { actorFor, closeDb, db, orderCount, seed, setStockMilli, stockMilli } from '../helpers/db';

beforeAll(async () => {
  await seed();
});
afterAll(async () => {
  await closeDb();
});

function expectCode(error: unknown, code: string): void {
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
}

describe('order creation', () => {
  it('creates an order, snapshots it, takes stock and writes audit + outbox', async () => {
    const actor = await actorFor('waiter.maadi@demo.local');
    const beansBefore = await stockMilli(SEED.inventory.maadiBeans);

    const result = await createStaffOrder(db(), {
      actor,
      idempotencyKey: 'idem-success-0001',
      input: {
        branchId: SEED.branchMaadi,
        tableId: SEED.tables.maadiT1,
        source: 'WAITER',
        serviceType: 'DINE_IN',
        status: 'SUBMITTED',
        items: [
          { productId: SEED.products.espresso, quantity: 2, modifierIds: [SEED.modifiers.extraShot] },
        ],
      },
    });

    expect(result.replayed).toBe(false);
    expect(result.order.subtotalMinor).toBe(12000);
    expect(result.order.totalMinor).toBe(12000);
    expect(result.order.items).toHaveLength(1);
    expect(result.order.items[0]?.productName).toBe('Espresso');
    expect(result.order.items[0]?.modifiers[0]?.name).toBe('Extra espresso shot');
    expect(result.order.items[0]?.station).toBe('BAR');
    expect(await stockMilli(SEED.inventory.maadiBeans)).toBe(beansBefore - 54_000);

    const ledger = await db()
      .select({ delta: inventoryLedger.deltaMilli, reason: inventoryLedger.reason })
      .from(inventoryLedger)
      .where(eq(inventoryLedger.orderId, result.order.id));
    expect(ledger.length).toBeGreaterThanOrEqual(2);
    expect(ledger.every((row) => row.reason === 'ORDER_DEDUCTION' && row.delta < 0)).toBe(true);

    const audit = await db()
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, result.order.id), eq(auditLogs.action, 'order.created')));
    expect(audit).toHaveLength(1);

    const events = await db()
      .select({ type: outboxEvents.type })
      .from(outboxEvents)
      .where(sql`${outboxEvents.payload}->>'orderId' = ${result.order.id}`);
    expect(events.map((event) => event.type)).toContain('order.created');
  });

  it('returns the same order for a retry with the same idempotency key', async () => {
    const actor = await actorFor('waiter.maadi@demo.local');
    const input = {
      branchId: SEED.branchMaadi,
      source: 'WAITER' as const,
      serviceType: 'DINE_IN' as const,
      status: 'SUBMITTED' as const,
      items: [{ productId: SEED.products.turkish, quantity: 1, modifierIds: [] }],
    };
    const before = await orderCount();
    const beansBefore = await stockMilli(SEED.inventory.maadiBeans);

    const first = await createStaffOrder(db(), { actor, idempotencyKey: 'idem-retry-0001', input });
    const second = await createStaffOrder(db(), { actor, idempotencyKey: 'idem-retry-0001', input });

    expect(second.replayed).toBe(true);
    expect(second.order.id).toBe(first.order.id);
    expect(await orderCount()).toBe(before + 1);
    expect(await stockMilli(SEED.inventory.maadiBeans)).toBe(beansBefore - 14_000);
  });

  it('rejects reuse of an idempotency key with a different payload', async () => {
    const actor = await actorFor('waiter.maadi@demo.local');
    await createStaffOrder(db(), {
      actor,
      idempotencyKey: 'idem-reuse-0001',
      input: {
        branchId: SEED.branchMaadi,
        source: 'WAITER',
        serviceType: 'TAKEAWAY',
        status: 'SUBMITTED',
        items: [{ productId: SEED.products.water, quantity: 1, modifierIds: [] }],
      },
    });

    try {
      await createStaffOrder(db(), {
        actor,
        idempotencyKey: 'idem-reuse-0001',
        input: {
          branchId: SEED.branchMaadi,
          source: 'WAITER',
          serviceType: 'TAKEAWAY',
          status: 'SUBMITTED',
          items: [{ productId: SEED.products.water, quantity: 4, modifierIds: [] }],
        },
      });
      throw new Error('expected an idempotency conflict');
    } catch (error) {
      expectCode(error, 'IDEMPOTENCY_KEY_REUSED');
    }
  });

  it('rejects a missing required modifier group', async () => {
    const actor = await actorFor('waiter.maadi@demo.local');
    try {
      await createStaffOrder(db(), {
        actor,
        idempotencyKey: 'idem-modifier-0001',
        input: {
          branchId: SEED.branchMaadi,
          source: 'WAITER',
          serviceType: 'TAKEAWAY',
          status: 'SUBMITTED',
          items: [{ productId: SEED.products.flatWhite, quantity: 1, modifierIds: [] }],
        },
      });
      throw new Error('expected a modifier error');
    } catch (error) {
      expectCode(error, 'MODIFIER_INVALID');
    }
  });

  it('rejects an 86 product at the branch', async () => {
    const actor = await actorFor('manager.zayed@demo.local');
    try {
      await createStaffOrder(db(), {
        actor,
        idempotencyKey: 'idem-86-0001',
        input: {
          branchId: SEED.branchZayed,
          source: 'WAITER',
          serviceType: 'TAKEAWAY',
          status: 'SUBMITTED',
          items: [{ productId: SEED.products.chickenSandwich, quantity: 1, modifierIds: [] }],
        },
      });
      throw new Error('expected an availability error');
    } catch (error) {
      expectCode(error, 'PRODUCT_UNAVAILABLE');
    }
  });

  it('rolls the whole order back when an ingredient is short', async () => {
    const actor = await actorFor('waiter.maadi@demo.local');
    const ordersBefore = await orderCount();
    await setStockMilli(SEED.inventory.maadiBeans, 20_000);
    const ledgerBefore = await db().select({ count: sql<number>`count(*)::int` }).from(inventoryLedger);

    try {
      await createStaffOrder(db(), {
        actor,
        idempotencyKey: 'idem-shortstock-0001',
        input: {
          branchId: SEED.branchMaadi,
          source: 'WAITER',
          serviceType: 'TAKEAWAY',
          status: 'SUBMITTED',
          items: [
            { productId: SEED.products.water, quantity: 1, modifierIds: [] },
            { productId: SEED.products.espresso, quantity: 2, modifierIds: [SEED.modifiers.extraShot] },
          ],
        },
      });
      throw new Error('expected an insufficient stock error');
    } catch (error) {
      expectCode(error, 'INSUFFICIENT_STOCK');
    }

    expect(await orderCount()).toBe(ordersBefore);
    expect(await stockMilli(SEED.inventory.maadiBeans)).toBe(20_000);
    const ledgerAfter = await db().select({ count: sql<number>`count(*)::int` }).from(inventoryLedger);
    expect(ledgerAfter[0]?.count).toBe(ledgerBefore[0]?.count);

    await setStockMilli(SEED.inventory.maadiBeans, 5_000_000);
  });
});

describe('a product with no station', () => {
  it('still reaches a screen: the ticket goes to the kitchen', async () => {
    // A product added before the form defaulted to a station keeps NONE in the
    // database. Such a ticket used to be created for nobody: the kitchen filters
    // on KITCHEN and the bar on BAR, so it was silently lost.
    const actor = await actorFor('waiter.maadi@demo.local');
    const [orphan] = await db()
      .select()
      .from(products)
      .where(eq(products.id, SEED.products.espresso))
      .limit(1);
    const inserted = await db()
      .insert(products)
      .values({
        tenantId: orphan!.tenantId,
        categoryId: orphan!.categoryId,
        name: `Orphan ${Date.now()}`,
        sku: `ORPHAN-${Date.now()}`,
        basePriceMinor: 5000,
        station: 'NONE',
      })
      .returning();
    const productId = inserted[0]!.id;

    const result = await createStaffOrder(db(), {
      actor,
      idempotencyKey: `idem-orphan-${Date.now()}`,
      input: {
        branchId: SEED.branchMaadi,
        source: 'WAITER',
        serviceType: 'TAKEAWAY',
        status: 'SUBMITTED',
        items: [{ productId, quantity: 1, modifierIds: [] }],
      },
    });

    expect(result.order.items[0]?.station).toBe('KITCHEN');
  });
});
