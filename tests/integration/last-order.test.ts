import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '@/db/seed-data';
import { createStaffOrder } from '@/server/services/create-order';
import { lastOrderForActor } from '@/server/services/last-order';
import { AppError } from '@/server/errors';
import { actorFor, closeDb, db, seed } from '../helpers/db';

beforeAll(async () => {
  await seed();
});
afterAll(async () => {
  await closeDb();
});

describe('repeat last order', () => {
  it('returns the lines of the person\u2019s most recent order in the branch', async () => {
    const waiter = await actorFor('waiter.maadi@demo.local');
    await createStaffOrder(db(), {
      actor: waiter,
      idempotencyKey: 'idem-last-0001',
      input: {
        branchId: SEED.branchMaadi,
        source: 'WAITER',
        serviceType: 'TAKEAWAY',
        status: 'SUBMITTED',
        items: [
          { productId: SEED.products.flatWhite, quantity: 2, modifierIds: [SEED.modifiers.sizeLarge] },
          { productId: SEED.products.turkish, quantity: 1, modifierIds: [] },
        ],
      },
    });

    const last = await lastOrderForActor(db(), { actor: waiter, branchId: SEED.branchMaadi });
    expect(last).toBeTruthy();
    expect(last!.lines).toHaveLength(2);
    const flatWhite = last!.lines.find((line) => line.productId === SEED.products.flatWhite);
    expect(flatWhite?.quantity).toBe(2);
    expect(flatWhite?.modifierIds).toEqual([SEED.modifiers.sizeLarge]);
  });

  it('returns null when the person has not ordered in that branch', async () => {
    const cashier = await actorFor('cashier.zayed@demo.local');
    const last = await lastOrderForActor(db(), { actor: cashier, branchId: SEED.branchZayed });
    expect(last).toBeNull();
  });

  it('refuses a branch the person is not assigned to', async () => {
    const waiter = await actorFor('waiter.maadi@demo.local');
    await expect(
      lastOrderForActor(db(), { actor: waiter, branchId: SEED.branchZayed }),
    ).rejects.toBeInstanceOf(AppError);
  });
});
