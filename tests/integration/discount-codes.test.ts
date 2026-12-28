import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { SEED } from '@/db/seed-data';
import { discountCodes, discountCodeRedemptions, orders } from '@/db/schema';
import { createStaffOrder } from '@/server/services/create-order';
import { createDiscountCode, listDiscountCodes, previewDiscountCode, revokeDiscountCode } from '@/server/services/discount-code-admin';
import { applyOrderDiscount } from '@/server/services/discounts';
import { AppError } from '@/server/errors';
import { actorFor, closeDb, db, seed } from '../helpers/db';

beforeAll(async () => {
  await seed();
});
afterAll(async () => {
  await closeDb();
});

let counter = 0;
async function order() {
  const waiter = await actorFor('waiter.maadi@demo.local');
  counter += 1;
  return createStaffOrder(db(), {
    actor: waiter,
    idempotencyKey: `idem-code-${counter}`,
    input: {
      branchId: SEED.branchMaadi,
      source: 'WAITER',
      serviceType: 'TAKEAWAY',
      status: 'SUBMITTED',
      items: [{ productId: SEED.products.flatWhite, quantity: 2, modifierIds: [SEED.modifiers.sizeLarge] }],
    },
  });
}

let codeSeq = 0;
async function makeCode(overrides: Partial<Parameters<typeof createDiscountCode>[1]> = {}) {
  const manager = await actorFor('manager.maadi@demo.local');
  codeSeq += 1;
  return createDiscountCode(db(), {
    actor: manager,
    code: `TESTCODE${codeSeq}`,
    mode: 'ONE_TIME',
    kind: 'PERCENT',
    value: 1000,
    reason: 'test code',
    ...overrides,
  });
}

describe('discount codes', () => {
  it('lets a one-time code discount one order without a manager PIN', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const code = await makeCode();
    const created = await order();
    const subtotal = created.order.subtotalMinor;

    const view = await applyOrderDiscount(db(), {
      actor: cashier,
      orderId: created.order.id,
      code: code.code,
    });

    expect(view.discountMinor).toBe(Math.floor((subtotal * 1000) / 10_000));
    expect(view.totalMinor).toBe(subtotal - view.discountMinor + view.taxMinor + view.serviceChargeMinor);

    const redemptions = await db()
      .select()
      .from(discountCodeRedemptions)
      .where(eq(discountCodeRedemptions.codeId, code.id));
    expect(redemptions).toHaveLength(1);
  });

  it('spends a one-time code exactly once', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const code = await makeCode();
    const first = await order();
    await applyOrderDiscount(db(), { actor: cashier, orderId: first.order.id, code: code.code });

    const second = await order();
    await expect(
      applyOrderDiscount(db(), { actor: cashier, orderId: second.order.id, code: code.code }),
    ).rejects.toBeInstanceOf(AppError);

    const row = (await db().select().from(discountCodes).where(eq(discountCodes.id, code.id)).limit(1))[0]!;
    expect(row.usedCount).toBe(1);
  });

  it('keeps a standing code usable and lets the manager revoke it', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const manager = await actorFor('manager.maadi@demo.local');
    const code = await makeCode({ mode: 'STANDING', code: `STANDING${++codeSeq}` });

    for (let index = 0; index < 2; index += 1) {
      const created = await order();
      const view = await applyOrderDiscount(db(), { actor: cashier, orderId: created.order.id, code: code.code });
      expect(view.discountMinor).toBeGreaterThan(0);
    }

    await revokeDiscountCode(db(), { actor: manager, codeId: code.id });
    const created = await order();
    await expect(
      applyOrderDiscount(db(), { actor: cashier, orderId: created.order.id, code: code.code }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it('will not let a manager create a code for a branch they do not run', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    await expect(
      createDiscountCode(db(), {
        actor: manager,
        code: `ZAYED${++codeSeq}`,
        mode: 'STANDING',
        kind: 'PERCENT',
        value: 1000,
        reason: 'other branch only',
        branchId: SEED.branchZayed,
      }),
    ).rejects.toBeInstanceOf(AppError);
  });

  it('will not let a cashier create or list codes', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    await expect(
      createDiscountCode(db(), {
        actor: cashier,
        code: 'CHEAT50',
        mode: 'STANDING',
        kind: 'PERCENT',
        value: 5000,
        reason: 'not allowed',
      }),
    ).rejects.toBeInstanceOf(AppError);
    await expect(listDiscountCodes(db(), { actor: cashier })).rejects.toBeInstanceOf(AppError);
  });

  it('previews what a code gives without applying it', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    const code = await makeCode();
    const created = await order();
    const preview = await previewDiscountCode(db(), {
      actor: cashier,
      code: code.code.toLowerCase(),
      orderId: created.order.id,
    });
    expect(preview.appliesMinor).toBe(Math.floor((created.order.subtotalMinor * 1000) / 10_000));

    const untouched = (await db().select().from(orders).where(eq(orders.id, created.order.id)).limit(1))[0]!;
    expect(untouched.discountMinor).toBe(0);
  });

  it('previews the same amount on the till subtotal that the sale then charges', async () => {
    // The till checks the code before the order exists, so the preview is worked
    // out on the subtotal it has rung up. If the two disagreed, the customer would
    // be told one price and charged another.
    const cashier = await actorFor('cashier.maadi@demo.local');
    const code = await makeCode({ kind: 'AMOUNT', value: 1500 });
    const created = await order();

    const beforeOrder = await previewDiscountCode(db(), {
      actor: cashier,
      code: code.code,
      subtotalMinor: created.order.subtotalMinor,
    });
    const onOrder = await previewDiscountCode(db(), {
      actor: cashier,
      code: code.code,
      orderId: created.order.id,
    });
    expect(beforeOrder.appliesMinor).toBe(onOrder.appliesMinor);
    expect(beforeOrder.appliesMinor).toBe(Math.min(1500, created.order.subtotalMinor));
  });

  it('says which rule stopped a code, so the counter can explain it', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    await expect(
      previewDiscountCode(db(), { actor: cashier, code: 'NOPE123', subtotalMinor: 5000 }),
    ).rejects.toMatchObject({ details: [{ field: 'DISCOUNT_NOT_FOUND' }] });

    // A code cannot be created already expired, so it is aged after the fact.
    const expired = await makeCode();
    await db()
      .update(discountCodes)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(discountCodes.id, expired.id));
    await expect(
      previewDiscountCode(db(), { actor: cashier, code: expired.code, subtotalMinor: 5000 }),
    ).rejects.toMatchObject({ details: [{ field: 'DISCOUNT_EXPIRED' }] });
  });
});
