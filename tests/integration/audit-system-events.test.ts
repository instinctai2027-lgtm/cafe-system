import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, desc, eq, isNull } from 'drizzle-orm';

import { auditLogs, branches, organizations } from '@/db/schema';
import { SEED } from '@/db/seed-data';
import {
  SYSTEM_EVENT_ACTION,
  countSystemEvents,
  writeAuditLog,
  writeSystemEvent,
} from '@/server/services/audit';
import { runHealthChecks } from '@/server/services/health';
import { closeDb, db, seed } from '../helpers/db';

/**
 * The audit log must be able to say "this row was added on purpose, outside the
 * application" without editing history: a documented system event appended to
 * the chain, and a health check that tells a real break from a documented one.
 */

const OTHER_ORG = '00000000-0000-4000-8000-00000000ab01';

beforeAll(async () => {
  await seed();
  await db().insert(organizations).values({ id: OTHER_ORG, name: 'Second Cafe', slug: 'second-cafe' });
});

afterAll(async () => {
  // audit_logs is append-only by trigger, so the rows this test wrote stay in the
  // throwaway test database; the schema is recreated on the next run.
  await closeDb();
});

describe('system events', () => {
  it('appends a documented entry to the chain without touching older rows', async () => {
    const before = await db()
      .select({ id: auditLogs.id, entryHash: auditLogs.entryHash })
      .from(auditLogs)
      .where(eq(auditLogs.tenantId, OTHER_ORG))
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(1);

    await writeSystemEvent(db(), {
      tenantId: OTHER_ORG,
      entityType: 'users',
      entityId: 'owner-account',
      note: 'An owner account was created directly in the database, outside the application.',
      metadata: { table: 'users', reason: 'bootstrap' },
    });

    const after = await db()
      .select({
        action: auditLogs.action,
        actorRole: auditLogs.actorRole,
        actorUserId: auditLogs.actorUserId,
        prevHash: auditLogs.prevHash,
        metadata: auditLogs.metadata,
      })
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, OTHER_ORG), eq(auditLogs.action, SYSTEM_EVENT_ACTION)))
      .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
      .limit(1);

    expect(after[0]?.action).toBe(SYSTEM_EVENT_ACTION);
    expect(after[0]?.actorRole).toBe('SYSTEM');
    expect(after[0]?.actorUserId).toBeNull();
    // it chains from the previous head, and the previous head is unchanged
    expect(after[0]?.prevHash).toBe(before[0]?.entryHash ?? null);

    if (before[0]) {
      const stillThere = await db()
        .select({ entryHash: auditLogs.entryHash })
        .from(auditLogs)
        .where(eq(auditLogs.id, before[0].id));
      expect(stillThere[0]?.entryHash).toBe(before[0].entryHash);
    }
  });

  it('counts the documented events for a chain', async () => {
    expect(await countSystemEvents(db(), OTHER_ORG)).toBeGreaterThan(0);
  });
});

describe('audit chain health', () => {
  it('reports ok when two organisations both write to their own chains', async () => {
    await writeAuditLog(db(), {
      tenantId: OTHER_ORG,
      action: 'order.created',
      entityType: 'orders',
      entityId: 'one',
    });
    await writeAuditLog(db(), {
      tenantId: OTHER_ORG,
      action: 'order.created',
      entityType: 'orders',
      entityId: 'two',
    });
    // the newest row globally belongs to the second organisation; the check must
    // compare it against its own chain, not against the first organisation's row
    const report = await runHealthChecks(db());
    const audit = report.checks.find((check) => check.key === 'auditChain');
    expect(audit?.status).toBe('ok');
  });

  it('reports a break when the newest entry does not chain from its predecessor', async () => {
    // The log is append-only by trigger, so a rewrite is simulated the way an
    // attacker with database access would have to do it: by appending a row whose
    // predecessor hash does not match the row before it. The whole thing runs in
    // a transaction that is rolled back, so the shared test database keeps no
    // forged row for another file to trip over.
    await expect(
      db().transaction(async (tx) => {
        await tx.insert(auditLogs).values({
          tenantId: OTHER_ORG,
          action: 'order.created',
          entityType: 'orders',
          entityId: 'forged',
          prevHash: 'deadbeef',
          entryHash: 'deadbeef',
        });

        const report = await runHealthChecks(tx as never);
        const audit = report.checks.find((check) => check.key === 'auditChain');
        expect(audit?.status).toBe('fail');

        throw new Error('rollback');
      }),
    ).rejects.toThrow('rollback');
  });
});

describe('stuck order counting', () => {
  it('counts open orders at open branches, and reports closed-branch leftovers separately', async () => {
    const { orders } = await import('@/db/schema');
    const fourHoursAgo = new Date(Date.now() - 5 * 60 * 60 * 1000);

    const insert = (orderNumber: number, branchId: string) =>
      db().insert(orders).values({
        tenantId: SEED.org,
        branchId,
        orderNumber,
        status: 'SUBMITTED',
        source: 'WAITER',
        serviceType: 'DINE_IN',
        idempotencyKey: `stuck-${orderNumber}`,
        requestHash: `stuck-hash-${orderNumber}`,
        currency: 'EGP',
        subtotalMinor: 1000,
        discountMinor: 0,
        taxMinor: 0,
        serviceChargeMinor: 0,
        totalMinor: 1000,
        updatedAt: fourHoursAgo,
      });

    await insert(8801, SEED.branchMaadi);
    await insert(8802, SEED.branchZayed);
    await db().update(branches).set({ isActive: false }).where(eq(branches.id, SEED.branchMaadi));

    try {
      const report = await runHealthChecks(db());
      const stuck = report.checks.find((check) => check.key === 'stuckOrders');
      // one order at the open branch; the one on the closed branch is a cleanup note
      expect(stuck?.value).toBe(1);
      expect(stuck?.detail).toContain('closed');
    } finally {
      await db().update(branches).set({ isActive: true }).where(eq(branches.id, SEED.branchMaadi));
    }
  });
});
