import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '@/db/seed-data';
import { enrollKiosk, revokeKiosk, rotateKiosk } from '@/server/services/kiosk-devices';
import { createPublicOrder } from '@/server/services/create-order';
import { AppError } from '@/server/errors';
import { createPublicOrderSchema } from '@/server/validation/orders';
import { payments } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { actorFor, closeDb, db, seed } from '../helpers/db';

beforeAll(async () => {
  await seed();
  // A kiosk is a device now, not a code for the branch: it has to be enrolled
  // before it can order at all.
  const manager = await actorFor('manager.maadi@demo.local');
  const enrolled = await enrollKiosk(db(), {
    actor: manager,
    branchId: SEED.branchMaadi,
    label: 'كشك المدخل',
  });
  liveToken = enrolled.token;
  kioskId = enrolled.device.id;
});
afterAll(async () => {
  await closeDb();
});

/** The credential of the enrolled Maadi kiosk; rotation replaces it. */
let liveToken = '';
let kioskId = '';

/** The value that used to ship in the repository, and must not work any more. */
const RETIRED_TOKEN = 'seed-kiosk-maadi-shared-7a3f92c1';

const kioskOrder = (kioskToken: string, key: string) =>
  createPublicOrder(db(), {
    idempotencyKey: key,
    // The API route validates the body before the service sees it, so the test
    // goes through the same schema instead of hand-building the defaults.
    input: createPublicOrderSchema.parse({
      kioskToken,
      source: 'KIOSK',
      serviceType: 'TAKEAWAY',
      items: [{ productId: SEED.products.espresso, quantity: 1, modifierIds: [] }],
    }),
  });

describe('kiosk codes', () => {
  it('mints a credential per device instead of shipping one in the source', () => {
    expect(liveToken).not.toBe(RETIRED_TOKEN);
    expect(liveToken.length).toBeGreaterThanOrEqual(20);
    expect(liveToken).not.toContain('seed-kiosk');
  });

  it('refuses the retired shared code that used to be in the repository', async () => {
    await expect(kioskOrder(RETIRED_TOKEN, 'idem-kiosk-retired')).rejects.toThrow(AppError);
  });

  it('accepts the credential of the enrolled device', async () => {
    const created = await kioskOrder(liveToken, 'idem-kiosk-live');
    expect(created.order.status).toBe('SUBMITTED');
    expect(created.order.branchId).toBe(SEED.branchMaadi);
  });

  it('stops the old credential the moment the device is rotated', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const previous = liveToken;
    const rotated = await rotateKiosk(db(), { actor: manager, kioskId });
    expect(rotated.token).not.toBe(previous);
    liveToken = rotated.token;

    // The credential on the tablet is now worthless, and the new one works.
    await expect(kioskOrder(previous, 'idem-kiosk-after-rotate')).rejects.toThrow(AppError);
    const created = await kioskOrder(rotated.token, 'idem-kiosk-new');
    expect(created.order.branchId).toBe(SEED.branchMaadi);
  });

  it('stops a revoked device, and leaves the other devices on the branch working', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const second = await enrollKiosk(db(), {
      actor: manager,
      branchId: SEED.branchMaadi,
      label: 'كشك التراس',
    });

    await revokeKiosk(db(), { actor: manager, kioskId, reason: 'stolen tablet' });

    await expect(kioskOrder(liveToken, 'idem-kiosk-revoked')).rejects.toThrow(AppError);
    const other = await kioskOrder(second.token, 'idem-kiosk-other');
    expect(other.order.branchId).toBe(SEED.branchMaadi);

    // Put the first device back for the rest of the file.
    const fresh = await enrollKiosk(db(), {
      actor: manager,
      branchId: SEED.branchMaadi,
      label: 'كشك المدخل',
    });
    liveToken = fresh.token;
    kioskId = fresh.device.id;
  });

  it('keeps a kiosk order unpaid: the code orders, it does not pay', async () => {
    const created = await kioskOrder(liveToken, 'idem-kiosk-unpaid');
    // Nothing about a kiosk code can settle a bill; the till does that.
    expect(created.order.status).not.toBe('PAID');
    const paid = await db()
      .select({ id: payments.id })
      .from(payments)
      .where(eq(payments.orderId, created.order.id));
    expect(paid).toHaveLength(0);
  });
});
