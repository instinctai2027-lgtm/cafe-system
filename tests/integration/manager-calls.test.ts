import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import 'drizzle-orm';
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
    const { call } = await callManager(db(), { actor: waiter, branchId: SEED.branchMaadi });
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

  it('can be taken back by the person who called it', async () => {
    // A wrong tap on a tablet must not page a manager who then walks over for
    // nothing: the caller closes their own call.
    const cashier = await actorFor('cashier.maadi@demo.local');
    // A clean slate: the cooldown after an answered call is a minute, and this
    // test is about the withdrawal, not about waiting.
    await db().delete(managerCalls);
    const { call } = await callManager(db(), { actor: cashier, branchId: SEED.branchMaadi });

    const mine = await listManagerCalls(db(), { actor: cashier });
    expect(mine.map((row) => row.id)).toEqual([call.id]);

    const closed = await acknowledgeCall(db(), { actor: cashier, callId: call.id });
    expect(closed.status).toBe('ACKNOWLEDGED');

    const manager = await actorFor('manager.maadi@demo.local');
    const open = await listManagerCalls(db(), { actor: manager });
    expect(open.map((row) => row.id)).not.toContain(call.id);

    // Leave the board as this test found it, cooldown included.
    await db().delete(managerCalls);
  });

  it('is invisible to the staff who call, because they are not the ones answering', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    expect(await listManagerCalls(db(), { actor: cashier })).toHaveLength(0);
  });

  it('answers a second tap with the call that is already waiting, not a second one', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    await db().delete(managerCalls);
    const first = await callManager(db(), { actor: cashier, branchId: SEED.branchMaadi });
    const second = await callManager(db(), { actor: cashier, branchId: SEED.branchMaadi });
    const third = await callManager(db(), { actor: cashier, branchId: SEED.branchMaadi });
    expect(second.already).toBe(true);
    expect(third.already).toBe(true);
    expect(second.call.id).toBe(first.call.id);
    expect(third.call.id).toBe(first.call.id);
    expect(await db().select().from(managerCalls)).toHaveLength(1);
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
    const { call } = await callManager(db(), { actor: barista, branchId: SEED.branchMaadi });
    const zayed = await actorFor('manager.zayed@demo.local');
    await expect(acknowledgeCall(db(), { actor: zayed, callId: call.id })).rejects.toBeInstanceOf(AppError);
  });

  it('lets the caller raise a new call as soon as the manager has received the last one', async () => {
    const waiter = await actorFor('waiter2.maadi@demo.local');
    await db().delete(managerCalls);
    const first = await callManager(db(), { actor: waiter, branchId: SEED.branchMaadi });
    const manager = await actorFor('manager.maadi@demo.local');
    await acknowledgeCall(db(), { actor: manager, callId: first.call.id });

    const again = await callManager(db(), { actor: waiter, branchId: SEED.branchMaadi });
    expect(again.already).toBe(false);
    expect(again.call.status).toBe('OPEN');
    expect(again.call.id).not.toBe(first.call.id);
  });
});
