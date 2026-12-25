import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '@/db/seed-data';
import { createStaffOrder } from '@/server/services/create-order';
import { AppError } from '@/server/errors';
import { actorFor, closeDb, db, seed, setStockMilli, stockMilli } from '../helpers/db';

beforeAll(async () => {
  await seed();
});
afterAll(async () => {
  await closeDb();
});

describe('concurrent inventory deductions', () => {
  it('never oversells the last of an ingredient', async () => {
    await setStockMilli(SEED.inventory.maadiOrange, 6_000);
    const actor = await actorFor('waiter.maadi@demo.local');

    const attempts = await Promise.allSettled(
      Array.from({ length: 6 }, (_, index) =>
        createStaffOrder(db(), {
          actor,
          idempotencyKey: `idem-concurrent-${index}`,
          input: {
            branchId: SEED.branchMaadi,
            source: 'WAITER',
            serviceType: 'TAKEAWAY',
            status: 'SUBMITTED',
            items: [
              { productId: SEED.products.orange, quantity: 1, modifierIds: [SEED.modifiers.sizeMedium] },
            ],
          },
        }),
      ),
    );

    const succeeded = attempts.filter((attempt) => attempt.status === 'fulfilled');
    const failed = attempts.filter((attempt) => attempt.status === 'rejected');

    expect(succeeded).toHaveLength(2);
    expect(failed).toHaveLength(4);
    for (const failure of failed) {
      expect(((failure as PromiseRejectedResult).reason as AppError).code).toBe('INSUFFICIENT_STOCK');
    }
    expect(await stockMilli(SEED.inventory.maadiOrange)).toBe(0);

    await setStockMilli(SEED.inventory.maadiOrange, 60_000);
  });
});
