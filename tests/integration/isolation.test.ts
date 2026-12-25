import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { SEED } from '@/db/seed-data';
import { auditLogs } from '@/db/schema';
import { createStaffOrder } from '@/server/services/create-order';
import { getOrderForActor, listOrdersForActor } from '@/server/services/orders-read';
import { AppError } from '@/server/errors';
import { actorFor, closeDb, db, seed } from '../helpers/db';

let orderId: string;

beforeAll(async () => {
  await seed();
  const actor = await actorFor('waiter.maadi@demo.local');
  const created = await createStaffOrder(db(), {
    actor,
    idempotencyKey: 'idem-isolation-0001',
    input: {
      branchId: SEED.branchMaadi,
      source: 'WAITER',
      serviceType: 'TAKEAWAY',
      status: 'SUBMITTED',
      items: [{ productId: SEED.products.water, quantity: 1, modifierIds: [] }],
    },
  });
  orderId = created.order.id;
});
afterAll(async () => {
  await closeDb();
});

describe('tenant and branch isolation', () => {
  it('refuses an actor from another organization', async () => {
    const actor = await actorFor('waiter.maadi@demo.local');
    const foreign = { ...actor, tenantId: '00000000-0000-4000-8000-999999999999' };
    try {
      await getOrderForActor(db(), { actor: foreign, orderId });
      throw new Error('expected tenant isolation to hold');
    } catch (error) {
      expect((error as AppError).code).toBe('TENANT_FORBIDDEN');
    }
  });

  it('refuses a branch the user is not assigned to', async () => {
    const actor = await actorFor('waiter.maadi@demo.local');
    try {
      await createStaffOrder(db(), {
        actor,
        idempotencyKey: 'idem-isolation-0002',
        input: {
          branchId: SEED.branchZayed,
          source: 'WAITER',
          serviceType: 'TAKEAWAY',
          status: 'SUBMITTED',
          items: [{ productId: SEED.products.water, quantity: 1, modifierIds: [] }],
        },
      });
      throw new Error('expected branch isolation to hold');
    } catch (error) {
      expect((error as AppError).code).toBe('BRANCH_FORBIDDEN');
    }
  });

  it('refuses a role without order:create', async () => {
    const actor = await actorFor('barista.maadi@demo.local');
    try {
      await createStaffOrder(db(), {
        actor,
        idempotencyKey: 'idem-isolation-0003',
        input: {
          branchId: SEED.branchMaadi,
          source: 'WAITER',
          serviceType: 'TAKEAWAY',
          status: 'SUBMITTED',
          items: [{ productId: SEED.products.water, quantity: 1, modifierIds: [] }],
        },
      });
      throw new Error('expected a permission error');
    } catch (error) {
      expect((error as AppError).code).toBe('FORBIDDEN');
    }
  });

  it('lets a platform admin read across tenants and records it', async () => {
    const admin = await actorFor('admin@platform.local');
    const view = await getOrderForActor(db(), { actor: admin, orderId });
    expect(view.id).toBe(orderId);

    const audit = await db()
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, orderId), eq(auditLogs.action, 'platform.cross_tenant_access')));
    expect(audit).toHaveLength(1);
  });

  it('requires a platform admin to name a tenant for scoped queries', async () => {
    const admin = await actorFor('admin@platform.local');
    try {
      await listOrdersForActor(db(), { actor: admin, query: { branchId: SEED.branchMaadi } });
      throw new Error('expected a tenant requirement');
    } catch (error) {
      expect((error as AppError).code).toBe('VALIDATION_ERROR');
    }
  });
});
