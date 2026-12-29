import { and, eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { auditLogs, kioskDevices } from '@/db/schema';
import { SEED } from '@/db/seed-data';
import { createPublicOrder } from '@/server/services/create-order';
import { createPublicOrderSchema } from '@/server/validation/orders';
import {
  enrollKiosk,
  listKiosks,
  resolveKioskByToken,
  revokeKiosk,
  rotateKiosk,
} from '@/server/services/kiosk-devices';
import { actorFor, closeDb, db, seed } from '../helpers/db';

/**
 * One credential per kiosk.
 *
 * A kiosk used to prove itself with a code shared by the whole branch. Now each
 * device is a row with its own credential, its own state and its own last-seen
 * time, and revoking one device is enforced by the server on the next request.
 */

beforeEach(async () => {
  await seed();
});

afterAll(async () => {
  await closeDb();
});

async function order(token: string, key: string) {
  return createPublicOrder(db(), {
    idempotencyKey: key,
    input: createPublicOrderSchema.parse({
      kioskToken: token,
      source: 'KIOSK',
      serviceType: 'TAKEAWAY',
      items: [{ productId: SEED.products.espresso, quantity: 1, modifierIds: [] }],
    }),
  });
}

describe('enrolling a kiosk', () => {
  it('issues a credential once and stores only a hash', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const enrolled = await enrollKiosk(db(), {
      actor: manager,
      branchId: SEED.branchMaadi,
      label: 'كشك المدخل',
    });

    expect(enrolled.token.length).toBeGreaterThan(20);
    const row = (
      await db().select().from(kioskDevices).where(eq(kioskDevices.id, enrolled.device.id))
    )[0]!;
    expect(row.tokenHash).not.toBe(enrolled.token);
    expect(row.tokenHash).not.toContain(enrolled.token);

    // The list shows a prefix, never the credential.
    const listed = await listKiosks(db(), { actor: manager, branchId: SEED.branchMaadi });
    expect(listed.map((device) => device.label)).toContain('كشك المدخل');
    expect(JSON.stringify(listed)).not.toContain(enrolled.token);
  });

  it('records the enrolment in the audit trail without the credential', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const enrolled = await enrollKiosk(db(), {
      actor: manager,
      branchId: SEED.branchMaadi,
      label: 'كشك التراس',
    });

    const entries = await db()
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, enrolled.device.id), eq(auditLogs.action, 'kiosk.enrolled')));
    expect(entries).toHaveLength(1);
    expect(JSON.stringify(entries[0]?.after ?? {})).not.toContain(enrolled.token);
  });
});

describe('a revoked device', () => {
  it('cannot place an order, and its neighbour still can', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const first = await enrollKiosk(db(), { actor: manager, branchId: SEED.branchMaadi, label: 'كشك ١' });
    const second = await enrollKiosk(db(), { actor: manager, branchId: SEED.branchMaadi, label: 'كشك ٢' });

    await revokeKiosk(db(), { actor: manager, kioskId: first.device.id, reason: 'tablet replaced' });

    await expect(order(first.token, 'kiosk-revoked-1')).rejects.toThrow();
    expect(await resolveKioskByToken(db(), first.token)).toBeNull();

    const placed = await order(second.token, 'kiosk-second');
    expect(placed.order.branchId).toBe(SEED.branchMaadi);
  });

  it('records who revoked it and why', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const device = await enrollKiosk(db(), { actor: manager, branchId: SEED.branchMaadi, label: 'كشك ٣' });
    await revokeKiosk(db(), { actor: manager, kioskId: device.device.id, reason: 'lost' });

    const entries = await db()
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, device.device.id), eq(auditLogs.action, 'kiosk.revoked')));
    expect(entries).toHaveLength(1);
    expect((entries[0]?.metadata as { reason?: string }).reason).toBe('lost');
  });
});

describe('an expired device', () => {
  it('stops ordering when its credential expires', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const device = await enrollKiosk(db(), {
      actor: manager,
      branchId: SEED.branchMaadi,
      label: 'كشك مؤقت',
      expiresAt: new Date(Date.now() - 1_000),
    });

    await expect(order(device.token, 'kiosk-expired')).rejects.toThrow();
    const listed = await listKiosks(db(), { actor: manager, branchId: SEED.branchMaadi });
    expect(listed.find((row) => row.id === device.device.id)?.status).toBe('EXPIRED');
  });
});

describe('a working kiosk', () => {
  it('shows up as seen after it places an order', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const device = await enrollKiosk(db(), { actor: manager, branchId: SEED.branchMaadi, label: 'كشك ٤' });
    await order(device.token, 'kiosk-seen');

    const listed = await listKiosks(db(), { actor: manager, branchId: SEED.branchMaadi });
    const row = listed.find((entry) => entry.id === device.device.id)!;
    expect(row.lastSeenAt).not.toBeNull();
    expect(row.orderCount).toBeGreaterThanOrEqual(1);
  });

  it('rotates without touching the other devices', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const first = await enrollKiosk(db(), { actor: manager, branchId: SEED.branchMaadi, label: 'كشك ٥' });
    const second = await enrollKiosk(db(), { actor: manager, branchId: SEED.branchMaadi, label: 'كشك ٦' });

    const rotated = await rotateKiosk(db(), { actor: manager, kioskId: first.device.id });
    await expect(order(first.token, 'kiosk-old')).rejects.toThrow();
    const placed = await order(rotated.token, 'kiosk-new');
    expect(placed.order.branchId).toBe(SEED.branchMaadi);

    const still = await order(second.token, 'kiosk-untouched');
    expect(still.order.branchId).toBe(SEED.branchMaadi);
  });
});
