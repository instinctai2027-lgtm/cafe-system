import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { SEED, DEMO_MANAGER_PIN } from '@/db/seed-data';
import { auditLogs, orderDiscounts, orders } from '@/db/schema';
import { createStaffOrder } from '@/server/services/create-order';
import { applyOrderDiscount, removeOrderDiscount } from '@/server/services/discounts';
import { recordPayment } from '@/server/services/payments';
import { AppError } from '@/server/errors';
import { actorFor, closeDb, db, openDrawer, seed } from '../helpers/db';

beforeAll(async () => {
  await seed();
  await openDrawer();
});
afterAll(async () => {
  await closeDb();
});

let counter = 0;
async function order(subtotalProducts = 2) {
  const waiter = await actorFor('waiter.maadi@demo.local');
  counter += 1;
  return createStaffOrder(db(), {
    actor: waiter,
    idempotencyKey: `idem-discount-${counter}`,
    input: {
      branchId: SEED.branchMaadi,
      source: 'WAITER',
      serviceType: 'TAKEAWAY',
      status: 'SUBMITTED',
      items: [
        { productId: SEED.products.flatWhite, quantity: subtotalProducts, modifierIds: [SEED.modifiers.sizeLarge] },
      ],
    },
  });
}

describe('order discounts', () => {
  it('applies a small percentage discount and keeps the totals consistent', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const created = await order();
    const subtotal = created.order.subtotalMinor;

    const view = await applyOrderDiscount(db(), {
      actor: cashier,
      orderId: created.order.id,
      kind: 'PERCENT',
      value: 500,
      reason: 'Regular customer',
    });

    expect(view.discountMinor).toBe(Math.floor((subtotal * 500) / 10_000));
    expect(view.totalMinor).toBe(subtotal - view.discountMinor + view.taxMinor + view.serviceChargeMinor);

    const row = (await db().select().from(orders).where(eq(orders.id, created.order.id)).limit(1))[0]!;
    expect(row.discountMinor).toBe(view.discountMinor);
  });

  it('applies a fixed amount and replaces it when a second discount is entered', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const created = await order();

    await applyOrderDiscount(db(), {
      actor: cashier,
      orderId: created.order.id,
      kind: 'AMOUNT',
      value: 1000,
      reason: 'Damaged cup',
    });
    const view = await applyOrderDiscount(db(), {
      actor: cashier,
      orderId: created.order.id,
      kind: 'AMOUNT',
      value: 1500,
      reason: 'Damaged cup and saucer',
    });
    expect(view.discountMinor).toBe(1500);

    const rows = await db()
      .select()
      .from(orderDiscounts)
      .where(and(eq(orderDiscounts.tenantId, SEED.org), eq(orderDiscounts.orderId, created.order.id)));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.appliedMinor).toBe(1500);
  });

  it('demands a manager PIN above ten percent and records who approved it', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const created = await order();

    await expect(
      applyOrderDiscount(db(), {
        actor: cashier,
        orderId: created.order.id,
        kind: 'PERCENT',
        value: 2500,
        reason: 'Staff meal',
      }),
    ).rejects.toBeInstanceOf(AppError);

    const view = await applyOrderDiscount(db(), {
      actor: cashier,
      orderId: created.order.id,
      kind: 'PERCENT',
      value: 2500,
      reason: 'Staff meal',
      managerPin: DEMO_MANAGER_PIN,
    });
    expect(view.discountMinor).toBeGreaterThan(0);

    const row = (
      await db().select().from(orderDiscounts).where(eq(orderDiscounts.orderId, created.order.id)).limit(1)
    )[0]!;
    expect(row.approvedByUserId).toBeTruthy();

    const audit = (
      await db().select().from(auditLogs).where(eq(auditLogs.entityId, created.order.id))
    ).filter((entry) => entry.action === 'order.discount_applied');
    expect(audit).toHaveLength(1);
    expect((audit[0]!.metadata as Record<string, unknown>).approvedByUserId).toBe(row.approvedByUserId);
  });

  it('refuses a discount larger than the subtotal and a bad PIN', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const created = await order(1);

    await expect(
      applyOrderDiscount(db(), {
        actor: cashier,
        orderId: created.order.id,
        kind: 'AMOUNT',
        value: created.order.subtotalMinor + 1,
        reason: 'Too much',
      }),
    ).rejects.toBeInstanceOf(AppError);

    await expect(
      applyOrderDiscount(db(), {
        actor: cashier,
        orderId: created.order.id,
        kind: 'PERCENT',
        value: 5000,
        reason: 'Needs approval',
        managerPin: '0000',
      }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it('refuses a discount once the order is paid, and removing one restores the total', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const created = await order();
    const originalTotal = created.order.totalMinor;

    await applyOrderDiscount(db(), {
      actor: cashier,
      orderId: created.order.id,
      kind: 'AMOUNT',
      value: 500,
      reason: 'Small goodwill',
    });
    const restored = await removeOrderDiscount(db(), { actor: cashier, orderId: created.order.id });
    expect(restored.discountMinor).toBe(0);
    expect(restored.totalMinor).toBe(originalTotal);

    await recordPayment(db(), {
      actor: cashier,
      orderId: created.order.id,
      idempotencyKey: `idem-discount-pay-${counter}`,
      input: { method: 'CASH', amountMinor: restored.totalMinor },
    });

    await expect(
      applyOrderDiscount(db(), {
        actor: cashier,
        orderId: created.order.id,
        kind: 'AMOUNT',
        value: 500,
        reason: 'After payment',
      }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it('refuses a waiter and an order that was never sent', async () => {
    const waiter = await actorFor('waiter.maadi@demo.local');
    const created = await order();
    await expect(
      applyOrderDiscount(db(), {
        actor: waiter,
        orderId: created.order.id,
        kind: 'PERCENT',
        value: 500,
        reason: 'Waiter try',
      }),
    ).rejects.toBeInstanceOf(AppError);

    const draft = await createStaffOrder(db(), {
      actor: waiter,
      idempotencyKey: `idem-discount-draft-${counter}`,
      input: {
        branchId: SEED.branchMaadi,
        source: 'WAITER',
        serviceType: 'TAKEAWAY',
        status: 'DRAFT',
        items: [
          { productId: SEED.products.flatWhite, quantity: 1, modifierIds: [SEED.modifiers.sizeLarge] },
        ],
      },
    });
    const cashier = await actorFor('cashier.maadi@demo.local');
    await expect(
      applyOrderDiscount(db(), {
        actor: cashier,
        orderId: draft.order.id,
        kind: 'PERCENT',
        value: 500,
        reason: 'Draft discount',
      }),
    ).rejects.toBeInstanceOf(AppError);
  });
});
