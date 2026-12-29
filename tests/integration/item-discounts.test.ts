import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { SEED, DEMO_MANAGER_PIN } from '@/db/seed-data';
import { auditLogs, orderItems, orders } from '@/db/schema';
import { createStaffOrder } from '@/server/services/create-order';
import { applyItemDiscount, removeItemDiscount } from '@/server/services/item-discounts';
import { branchReport } from '@/server/services/reports';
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
async function openOrder() {
  const waiter = await actorFor('waiter.maadi@demo.local');
  counter += 1;
  const created = await createStaffOrder(db(), {
    actor: waiter,
    idempotencyKey: `idem-item-discount-${counter}`,
    input: {
      branchId: SEED.branchMaadi,
      source: 'WAITER',
      serviceType: 'TAKEAWAY',
      status: 'SUBMITTED',
      items: [
        { productId: SEED.products.turkish, quantity: 2, modifierIds: [] },
        { productId: SEED.products.flatWhite, quantity: 1, modifierIds: [SEED.modifiers.sizeLarge] },
      ],
    },
  });
  const tea = created.order.items.find((item) => item.productId === SEED.products.turkish)!;
  return { order: created.order, teaItemId: tea.id };
}

describe('item-level discounts', () => {
  it('discounts one line, shrinks the order subtotal and leaves the other line alone', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const { order, teaItemId } = await openOrder();
    const coffee = order.items.find((item) => item.productId === SEED.products.flatWhite)!;

    const view = await applyItemDiscount(db(), {
      actor: cashier,
      orderId: order.id,
      itemId: teaItemId,
      kind: 'PERCENT',
      value: 10_000,
      reason: 'الشاي على حسابنا',
      managerPin: DEMO_MANAGER_PIN,
    });

    const tea = view.items.find((item) => item.id === teaItemId)!;
    expect(tea.discountMinor).toBe(order.items.find((item) => item.id === teaItemId)!.lineTotalMinor);
    expect(tea.lineTotalMinor).toBe(0);
    expect(view.items.find((item) => item.id === coffee.id)!.lineTotalMinor).toBe(coffee.lineTotalMinor);
    expect(view.subtotalMinor).toBe(coffee.lineTotalMinor);
    expect(view.totalMinor).toBe(view.subtotalMinor - view.discountMinor + view.taxMinor + view.serviceChargeMinor);
  });

  it('refuses a discount above the line, and needs a PIN above ten percent', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const { order, teaItemId } = await openOrder();
    const lineTotal = order.items.find((item) => item.id === teaItemId)!.lineTotalMinor;

    await expect(
      applyItemDiscount(db(), {
        actor: cashier,
        orderId: order.id,
        itemId: teaItemId,
        kind: 'AMOUNT',
        value: lineTotal + 1,
        reason: 'Too much',
      }),
    ).rejects.toBeInstanceOf(AppError);

    await expect(
      applyItemDiscount(db(), {
        actor: cashier,
        orderId: order.id,
        itemId: teaItemId,
        kind: 'PERCENT',
        value: 5000,
        reason: 'Half price',
      }),
    ).rejects.toBeInstanceOf(AppError);

    const withPin = await applyItemDiscount(db(), {
      actor: cashier,
      orderId: order.id,
      itemId: teaItemId,
      kind: 'PERCENT',
      value: 5000,
      reason: 'Half price',
      managerPin: DEMO_MANAGER_PIN,
    });
    expect(withPin.items.find((item) => item.id === teaItemId)!.discountMinor).toBeGreaterThan(0);
  });

  it('writes an audit entry and can be removed', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const { order, teaItemId } = await openOrder();

    await applyItemDiscount(db(), {
      actor: cashier,
      orderId: order.id,
      itemId: teaItemId,
      kind: 'AMOUNT',
      value: 500,
      reason: 'Small goodwill',
    });

    const audit = (await db().select().from(auditLogs).where(eq(auditLogs.entityId, teaItemId))).filter(
      (entry) => entry.action === 'order.item_discount_applied',
    );
    expect(audit).toHaveLength(1);

    const restored = await removeItemDiscount(db(), { actor: cashier, orderId: order.id, itemId: teaItemId });
    expect(restored.items.find((item) => item.id === teaItemId)!.discountMinor).toBe(0);
    expect(restored.subtotalMinor).toBe(order.subtotalMinor);

    const row = (await db().select().from(orderItems).where(eq(orderItems.id, teaItemId)).limit(1))[0]!;
    expect(row.discountMinor).toBe(0);
  });

  it('updates the stored subtotal so reports read the net line', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const manager = await actorFor('manager.maadi@demo.local');
    const { order, teaItemId } = await openOrder();
    const lineTotal = order.items.find((item) => item.id === teaItemId)!.lineTotalMinor;

    await applyItemDiscount(db(), {
      actor: cashier,
      orderId: order.id,
      itemId: teaItemId,
      kind: 'AMOUNT',
      value: 1000,
      reason: 'Staff tea',
    });

    // Reports are built from paid orders' line totals, so the discount is already in
    // the number the report reads; this asserts the stored rows it reads from.
    const itemRow = (await db().select().from(orderItems).where(eq(orderItems.id, teaItemId)).limit(1))[0]!;
    expect(itemRow.lineTotalMinor).toBe(lineTotal - 1000);
    expect(itemRow.discountMinor).toBe(1000);
    const stored = (
      await db().select().from(orders).where(and(eq(orders.id, order.id), eq(orders.tenantId, SEED.org))).limit(1)
    )[0]!;
    expect(stored.subtotalMinor).toBe(order.subtotalMinor - 1000);
    expect(lineTotal).toBeGreaterThan(1000);

    // And a paid order with the discounted line reports the net amount.
    await recordPayment(db(), {
      actor: cashier,
      orderId: order.id,
      idempotencyKey: `idem-item-discount-pay-${counter}`,
      input: { method: 'CASH', amountMinor: stored.totalMinor },
    });
    const report = await branchReport(db(), { actor: manager, branchId: SEED.branchMaadi, days: 1 });
    const teaRow = report.productMix.find((row) => row.name === 'Turkish Coffee');
    expect(teaRow).toBeTruthy();
    expect(teaRow!.grossMinor).toBeLessThan(teaRow!.quantity * 5500);
  });

  it('refuses a waiter and a line from another order', async () => {
    const waiter = await actorFor('waiter.maadi@demo.local');
    const cashier = await actorFor('cashier.maadi@demo.local');
    const first = await openOrder();
    const second = await openOrder();

    await expect(
      applyItemDiscount(db(), {
        actor: waiter,
        orderId: first.order.id,
        itemId: first.teaItemId,
        kind: 'AMOUNT',
        value: 100,
        reason: 'Waiter try',
      }),
    ).rejects.toBeInstanceOf(AppError);

    await expect(
      applyItemDiscount(db(), {
        actor: cashier,
        orderId: first.order.id,
        itemId: second.teaItemId,
        kind: 'AMOUNT',
        value: 100,
        reason: 'Wrong order',
      }),
    ).rejects.toBeInstanceOf(AppError);
  });
});
