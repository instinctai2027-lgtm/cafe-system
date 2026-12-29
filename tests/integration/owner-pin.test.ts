import { and, eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { roles, userRoles, users } from '@/db/schema';
import { DEMO_MANAGER_PIN, SEED } from '@/db/seed-data';
import { createStaffOrder } from '@/server/services/create-order';
import { loadOrderView } from '@/server/services/order-view';
import { recordPayment, refundPayment } from '@/server/services/payments';
import { resetPersonSecret } from '@/server/services/users-admin';
import { actorFor, closeDb, db, openDrawer, seed } from '../helpers/db';

/**
 * The owner's PIN.
 *
 * The owner runs the business, so their PIN approves money going out - and nobody
 * below them can set that PIN, because a manager who could set it could approve
 * their own refunds with it and leave the owner's name on the audit trail.
 */

const OWNER_PIN = '9182';

beforeEach(async () => {
  await seed();
  await openDrawer();
});

afterAll(async () => {
  await closeDb();
});

/** Gives an existing staff member the owner role, the way the people screen does. */
async function makeOwner(email: string) {
  const row = (
    await db().select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1)
  )[0]!;
  const ownerRole = (
    await db().select({ id: roles.id }).from(roles).where(eq(roles.code, 'OWNER')).limit(1)
  )[0]!;
  const existing = await db()
    .select({ roleId: userRoles.roleId })
    .from(userRoles)
    .where(and(eq(userRoles.userId, row.id), eq(userRoles.roleId, ownerRole.id)));
  if (existing.length === 0) {
    await db().insert(userRoles).values({ userId: row.id, roleId: ownerRole.id, branchId: null });
  }
  return row.id;
}

describe('an owner approves with their PIN', () => {
  it('refunds money a manager could not have signed for alone', async () => {
    const ownerId = await makeOwner('manager.maadi@demo.local');
    const owner = await actorFor('manager.maadi@demo.local');
    await resetPersonSecret(db(), { actor: owner, userId: ownerId, pin: OWNER_PIN });

    const waiter = await actorFor('waiter.maadi@demo.local');
    const created = await createStaffOrder(db(), {
      actor: waiter,
      idempotencyKey: 'owner-refund',
      input: {
        branchId: SEED.branchMaadi,
        tableId: SEED.tables.maadiT2,
        source: 'WAITER',
        serviceType: 'DINE_IN',
        status: 'SUBMITTED',
        items: [{ productId: SEED.products.espresso, quantity: 1, modifierIds: [] }],
      },
    });
    const cashier = await actorFor('cashier.maadi@demo.local');
    const view = (await loadOrderView(db(), SEED.org, created.order.id))!;
    const paid = await recordPayment(db(), {
      actor: cashier,
      orderId: created.order.id,
      idempotencyKey: 'owner-refund-pay',
      input: { method: 'CASH', amountMinor: view.totalMinor },
    });

    const refund = await refundPayment(db(), {
      actor: cashier,
      paymentId: paid.payment.id,
      input: { amountMinor: 200, managerPin: OWNER_PIN, reason: 'owner approved' },
    });
    expect(refund.payment.amountMinor).toBe(200);
  });
});

describe('who may set the owner PIN', () => {
  it('refuses a manager trying to reset the owner', async () => {
    const ownerId = await makeOwner('manager.maadi@demo.local');
    // A second manager who is not an owner.
    const otherManager = await actorFor('manager.zayed@demo.local');

    let code = '';
    try {
      await resetPersonSecret(db(), { actor: otherManager, userId: ownerId, pin: '1111' });
    } catch (error) {
      code = (error as { code?: string }).code ?? '';
    }
    expect(code).toBe('FORBIDDEN');
  });

  it('lets an owner set their own PIN, stored as a hash and not the digits', async () => {
    const ownerId = await makeOwner('manager.maadi@demo.local');
    const owner = await actorFor('manager.maadi@demo.local');
    await resetPersonSecret(db(), { actor: owner, userId: ownerId, pin: OWNER_PIN });

    const row = (
      await db().select({ pinHash: users.pinHash }).from(users).where(eq(users.id, ownerId)).limit(1)
    )[0]!;
    expect(row.pinHash).toBeTruthy();
    expect(row.pinHash).not.toContain(OWNER_PIN);
  });

  it('still lets a manager set a cashier PIN', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const cashierRow = (
      await db().select({ id: users.id }).from(users).where(eq(users.email, 'cashier.maadi@demo.local')).limit(1)
    )[0]!;
    const result = await resetPersonSecret(db(), { actor: manager, userId: cashierRow.id, pin: '4321' });
    expect(result.changed).toContain('pin');
  });
});

// The seeded manager PIN is still the one the rest of the suite uses; keep the
// constant referenced so the file documents which PIN it relies on.
void DEMO_MANAGER_PIN;
