import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { SEED } from '@/db/seed-data';
import { managerCalls } from '@/db/schema';
import { acknowledgeCall, callManager, countOpenCalls, listManagerCalls } from '@/server/services/manager-calls';
import { AppError } from '@/server/errors';
import { actorFor, closeDb, db, seed } from '../helpers/db';

/**
 * Calling the branch manager.
 *
 * The call has to outlive the moment it was made - that is the whole point - so it
 * is a row, not a toast. These tests pin the three things that could make it
 * useless: the wrong branch seeing it, the same person paging repeatedly, and a
 * call that cannot be marked received.
 */

beforeAll(async () => {
  await seed();
  await db().delete(managerCalls);
});
afterAll(async () => {
  await closeDb();
});

describe('calling the branch manager', () => {
  it('records who called, in which branch, and shows it to that branch manager', async () => {
    const waiter = await actorFor('waiter.maadi@demo.local');
    const call = await callManager(db(), { actor: waiter, branchId: SEED.branchMaadi });
    expect(call.calledByName).toBe(waiter.fullName);
    expect(call.status).toBe('OPEN');

    const manager = await actorFor('manager.maadi@demo.local');
    const list = await listManagerCalls(db(), { actor: manager });
    expect(list.map((row) => row.id)).toContain(call.id);
    expect(await countOpenCalls(db(), { actor: manager })).toBe(1);
  });

  it('is invisible to a manager of another branch', async () => {
    const zayed = await actorFor('manager.zayed@demo.local');
    const list = await listManagerCalls(db(), { actor: zayed });
    expect(list).toHaveLength(0);
    expect(await countOpenCalls(db(), { actor: zayed })).toBe(0);
  });

  it('is invisible to the staff who call, because they are not the ones answering', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    expect(await listManagerCalls(db(), { actor: cashier })).toHaveLength(0);
  });

  it('refuses a second call while one is still open', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    await callManager(db(), { actor: cashier, branchId: SEED.branchMaadi });
    await expect(callManager(db(), { actor: cashier, branchId: SEED.branchMaadi })).rejects.toBeInstanceOf(AppError);
  });

  it('is marked received by the manager, and then leaves the open list', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const open = await listManagerCalls(db(), { actor: manager });
    const first = open[0]!;

    const acknowledged = await acknowledgeCall(db(), { actor: manager, callId: first.id });
    expect(acknowledged.status).toBe('ACKNOWLEDGED');

    const after = await listManagerCalls(db(), { actor: manager });
    expect(after.map((row) => row.id)).not.toContain(first.id);
  });

  it('will not let one branch acknowledge another branch\'s call', async () => {
    const barista = await actorFor('barista.maadi@demo.local');
    const call = await callManager(db(), { actor: barista, branchId: SEED.branchMaadi });
    const zayed = await actorFor('manager.zayed@demo.local');
    await expect(acknowledgeCall(db(), { actor: zayed, callId: call.id })).rejects.toBeInstanceOf(AppError);
  });

  it('holds the caller to a cooldown after the manager received the last call', async () => {
    const waiter = await actorFor('waiter2.maadi@demo.local');
    const call = await callManager(db(), { actor: waiter, branchId: SEED.branchMaadi });
    const manager = await actorFor('manager.maadi@demo.local');
    await acknowledgeCall(db(), { actor: manager, callId: call.id });

    await expect(callManager(db(), { actor: waiter, branchId: SEED.branchMaadi })).rejects.toBeInstanceOf(AppError);

    // and after the cooldown it works again
    await db()
      .update(managerCalls)
      .set({ acknowledgedAt: new Date(Date.now() - 120_000) })
      .where(eq(managerCalls.id, call.id));
    const again = await callManager(db(), { actor: waiter, branchId: SEED.branchMaadi });
    expect(again.status).toBe('OPEN');
  });
});
