import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SEED } from '@/db/seed-data';
import { updateBranchProduct } from '@/server/services/menu-admin';
import { adjustStock, listInventory } from '@/server/services/inventory-admin';
import { listAuditLog } from '@/server/services/audit-read';
import { listBranchesForActor } from '@/server/services/branches';
import { listUserDirectory } from '@/server/services/users-admin';
import { branchReport } from '@/server/services/reports';
import { assertLoginAllowed, recordLoginAttempt } from '@/server/auth/login-throttle';
import { createStaffOrder } from '@/server/services/create-order';
import { recordPayment } from '@/server/services/payments';
import { getBranchMenu } from '@/server/services/menu';
import { AppError } from '@/server/errors';
import { actorFor, closeDb, db, seed, stockMilli } from '../helpers/db';

beforeAll(async () => {
  await seed();
});
afterAll(async () => {
  await closeDb();
});

describe('branch admin services', () => {
  it('86s a product and reflects it in the branch menu, then restores it', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    await updateBranchProduct(db(), {
      actor: manager,
      branchId: SEED.branchMaadi,
      productId: SEED.products.espresso,
      is86: true,
    });
    const offMenu = await getBranchMenu(db(), { tenantId: SEED.org, branchId: SEED.branchMaadi });
    const off = offMenu.categories.flatMap((c) => c.products).find((p) => p.id === SEED.products.espresso);
    expect(off?.is86).toBe(true);
    expect(off?.isAvailable).toBe(false);

    await updateBranchProduct(db(), {
      actor: manager,
      branchId: SEED.branchMaadi,
      productId: SEED.products.espresso,
      is86: false,
    });
    const onMenu = await getBranchMenu(db(), { tenantId: SEED.org, branchId: SEED.branchMaadi });
    const on = onMenu.categories.flatMap((c) => c.products).find((p) => p.id === SEED.products.espresso);
    expect(on?.isAvailable).toBe(true);
  });

  it('overrides a price for one branch only', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    await updateBranchProduct(db(), {
      actor: manager,
      branchId: SEED.branchMaadi,
      productId: SEED.products.turkish,
      priceMinor: 5500,
    });
    const maadi = await getBranchMenu(db(), { tenantId: SEED.org, branchId: SEED.branchMaadi });
    const zayed = await getBranchMenu(db(), { tenantId: SEED.org, branchId: SEED.branchZayed });
    expect(maadi.categories.flatMap((c) => c.products).find((p) => p.id === SEED.products.turkish)?.priceMinor).toBe(5500);
    expect(zayed.categories.flatMap((c) => c.products).find((p) => p.id === SEED.products.turkish)?.priceMinor).toBe(5000);
  });

  it('refuses a role without menu:manage', async () => {
    const barista = await actorFor('barista.maadi@demo.local');
    await expect(
      updateBranchProduct(db(), {
        actor: barista,
        branchId: SEED.branchMaadi,
        productId: SEED.products.espresso,
        is86: true,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('restocks through the ledger and refuses to go below zero', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const before = await stockMilli(SEED.inventory.maadiCroissant);
    const result = await adjustStock(db(), {
      actor: manager,
      branchId: SEED.branchMaadi,
      inventoryItemId: SEED.inventory.maadiCroissant,
      deltaMilli: 5_000,
      note: 'delivery',
    });
    expect(result.quantityMilli).toBe(before + 5_000);

    await expect(
      adjustStock(db(), {
        actor: manager,
        branchId: SEED.branchMaadi,
        inventoryItemId: SEED.inventory.maadiCroissant,
        deltaMilli: -999_999_000,
      }),
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
  });

  it('lists the inventory with a low-stock flag', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const items = await listInventory(db(), { tenantId: SEED.org, branchId: SEED.branchMaadi });
    expect(items.length).toBeGreaterThan(5);
    expect(items.every((item) => typeof item.isLow === 'boolean')).toBe(true);
  });

  it('writes an audit trail and refuses a role without audit:read', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const entries = await listAuditLog(db(), { actor: manager, branchId: SEED.branchMaadi, limit: 20 });
    expect(entries.some((entry) => entry.action === 'menu.product_updated')).toBe(true);
    expect(entries.some((entry) => entry.action === 'inventory.adjusted')).toBe(true);

    const waiter = await actorFor('waiter.maadi@demo.local');
    await expect(listAuditLog(db(), { actor: waiter, branchId: SEED.branchMaadi })).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('scopes branches to the actor', async () => {
    const waiter = await actorFor('waiter.maadi@demo.local');
    const manager = await actorFor('manager.maadi@demo.local');
    expect((await listBranchesForActor(db(), waiter)).map((b) => b.code)).toEqual(['MAADI']);
    expect((await listBranchesForActor(db(), manager)).map((b) => b.code)).toEqual(['MAADI']);
  });

  it('lists the people directory for an admin', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const people = await listUserDirectory(db(), { actor: manager });
    expect(people.length).toBeGreaterThanOrEqual(7);
    const waiter = people.find((person) => person.email === 'waiter.maadi@demo.local');
    expect(waiter?.roles[0]?.code).toBe('WAITER');
    expect(waiter?.branches).toContain('Maadi');
  });

  it('reports sales, product mix and shifts after a payment', async () => {
    const waiter = await actorFor('waiter.maadi@demo.local');
    const cashier = await actorFor('cashier.maadi@demo.local');
    const manager = await actorFor('manager.maadi@demo.local');
    const created = await createStaffOrder(db(), {
      actor: waiter,
      idempotencyKey: 'idem-report-0001',
      input: {
        branchId: SEED.branchMaadi,
        source: 'WAITER',
        serviceType: 'TAKEAWAY',
        status: 'SUBMITTED',
        items: [{ productId: SEED.products.flatWhite, quantity: 2, modifierIds: [SEED.modifiers.sizeLarge] }],
      },
    });
    await recordPayment(db(), {
      actor: cashier,
      orderId: created.order.id,
      idempotencyKey: 'idem-report-pay-0001',
      input: { method: 'CARD', amountMinor: created.order.totalMinor },
    });

    const report = await branchReport(db(), { actor: manager, branchId: SEED.branchMaadi, days: 7 });
    expect(report.totals.orders).toBeGreaterThanOrEqual(1);
    expect(report.daily.length).toBeGreaterThanOrEqual(1);
    const flatWhite = report.productMix.find((row) => row.productId === SEED.products.flatWhite);
    expect(flatWhite?.quantity).toBeGreaterThanOrEqual(2);
    expect(report.paymentMix.some((row) => row.method === 'CARD')).toBe(true);
  });

  it('throttles repeated failed sign-ins', async () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await recordLoginAttempt(db(), { email: 'blocked@demo.local', ip: '10.0.0.9', succeeded: false });
    }
    await expect(assertLoginAllowed(db(), { email: 'blocked@demo.local', ip: '10.0.0.9' })).rejects.toBeInstanceOf(AppError);
    // A different account from a different address is unaffected.
    await expect(assertLoginAllowed(db(), { email: 'other@demo.local', ip: '10.0.0.10' })).resolves.toBeUndefined();
  });
});

describe('audit retention', () => {
  it('prunes entries past the window, keeps recent ones and records the prune', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const { auditLogs } = await import('@/db/schema');
    const { pruneAuditLogs } = await import('@/server/services/audit-read');

    await db().insert(auditLogs).values({
      tenantId: SEED.org,
      action: 'test.old_entry',
      entityType: 'test',
      entityId: 'old',
      createdAt: new Date(Date.now() - 200 * 24 * 60 * 60 * 1000),
    });
    await db().insert(auditLogs).values({
      tenantId: SEED.org,
      action: 'test.recent_entry',
      entityType: 'test',
      entityId: 'recent',
      createdAt: new Date(),
    });

    const result = await pruneAuditLogs(db(), { actor: manager, olderThanDays: 90 });
    expect(result.deleted).toBeGreaterThanOrEqual(1);

    const remaining = await db().select().from(auditLogs);
    expect(remaining.some((row) => row.action === 'test.old_entry')).toBe(false);
    expect(remaining.some((row) => row.action === 'test.recent_entry')).toBe(true);
    expect(remaining.some((row) => row.action === 'audit.pruned')).toBe(true);
  });

  it('refuses a window shorter than the floor and a non-admin', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const waiter = await actorFor('waiter.maadi@demo.local');
    const { pruneAuditLogs } = await import('@/server/services/audit-read');

    await expect(pruneAuditLogs(db(), { actor: manager, olderThanDays: 7 })).rejects.toBeInstanceOf(AppError);
    await expect(pruneAuditLogs(db(), { actor: waiter, olderThanDays: 90 })).rejects.toBeInstanceOf(AppError);
  });
});
