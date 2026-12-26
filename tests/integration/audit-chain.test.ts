import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { desc, eq, sql } from 'drizzle-orm';
import { SEED } from '@/db/seed-data';
import { auditLogs } from '@/db/schema';
import { writeAuditLog } from '@/server/services/audit';
import { verifyAuditChain } from '@/server/services/audit-read';
import { AppError } from '@/server/errors';
import { actorFor, closeDb, db, seed } from '../helpers/db';

beforeAll(async () => {
  await seed();
});
afterAll(async () => {
  await closeDb();
});

describe('audit hash chain', () => {
  it('chains every entry and verifies end to end', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    for (let index = 0; index < 3; index += 1) {
      await writeAuditLog(db(), {
        tenantId: SEED.org,
        branchId: SEED.branchMaadi,
        actorUserId: manager.userId,
        actorRole: 'BRANCH_MANAGER',
        action: `test.chain_${index}`,
        entityType: 'test',
        entityId: `chain-${index}`,
      });
    }

    const verification = await verifyAuditChain(db(), { actor: manager });
    expect(verification.ok).toBe(true);
    expect(verification.checked).toBeGreaterThanOrEqual(3);
    expect(verification.legacyPrefix).toBeGreaterThanOrEqual(0);
    expect(verification.brokenAtIndex).toBeNull();
  });

  it('refuses UPDATE and DELETE through the application connection', async () => {
    const reason = async (run: () => Promise<unknown>) => {
      try {
        await run();
        return 'no error';
      } catch (error) {
        const cause = (error as { cause?: { message?: string } }).cause;
        return `${(error as Error).message} ${cause?.message ?? ''}`;
      }
    };

    expect(await reason(() => db().update(auditLogs).set({ action: 'rewritten' }).where(eq(auditLogs.entityId, 'chain-0')))).toMatch(/append-only/i);
    expect(await reason(() => db().delete(auditLogs).where(eq(auditLogs.entityId, 'chain-0')))).toMatch(/append-only/i);
  });

  it('reports the first index where a chain breaks', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    // A database owner can still bypass the trigger; this is exactly the case the
    // verification exists to catch.
    await db().execute(sql`alter table audit_logs disable trigger audit_logs_append_only`);
    await db().execute(sql`update audit_logs set action = 'tampered' where entity_id = 'chain-1'`);
    await db().execute(sql`alter table audit_logs enable trigger audit_logs_append_only`);

    const verification = await verifyAuditChain(db(), { actor: manager });
    expect(verification.ok).toBe(false);
    expect(verification.reason).toBe('broken_hash');
    expect(verification.brokenAtIndex).not.toBeNull();
    // The chain is per organisation, so the index the verifier reports is an
    // index into that organisation's own log, not into every row in the table.
    const rows = await db()
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.tenantId, SEED.org))
      .orderBy(auditLogs.createdAt);
    expect(rows[verification.brokenAtIndex!]!.entityId).toBe('chain-1');
  });

  it('hashes the same entry the same way whatever order the keys arrive in', async () => {
    const { hashAuditEntry } = await import('@/server/services/audit');
    const base = {
      tenantId: SEED.org,
      branchId: SEED.branchMaadi,
      actorUserId: null,
      actorRole: 'BRANCH_MANAGER',
      action: 'test.canonical',
      entityType: 'test',
      entityId: 'canonical',
      ip: null,
      userAgent: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      prevHash: null,
    };
    const one = hashAuditEntry({ ...base, before: { a: 1, b: 2 }, after: { x: 1, y: [3, 4] }, metadata: null });
    const two = hashAuditEntry({ ...base, before: { b: 2, a: 1 }, after: { y: [3, 4], x: 1 }, metadata: null });
    expect(one).toBe(two);
  });

  it('refuses verification without the audit permission', async () => {
    const waiter = await actorFor('waiter.maadi@demo.local');
    await expect(verifyAuditChain(db(), { actor: waiter })).rejects.toBeInstanceOf(AppError);
  });
});
