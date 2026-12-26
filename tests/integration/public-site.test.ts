import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';

import { branches, organizations } from '@/db/schema';
import { SEED } from '@/db/seed-data';
import { getOrganizationBySlug, listPublicBranches } from '@/server/services/public-site';
import { closeDb, db, seed } from '../helpers/db';

/**
 * The customer site's front door: an organisation by slug, and the branches of
 * that organisation and no other.
 */

const OTHER_ORG = '00000000-0000-4000-8000-00000000ff01';
const OTHER_BRANCH = '00000000-0000-4000-8000-00000000ff02';

beforeAll(async () => {
  await seed();
  await db().insert(organizations).values({
    id: OTHER_ORG,
    name: 'Other Cafe',
    slug: 'other-cafe',
  });
  await db().insert(branches).values({
    id: OTHER_BRANCH,
    tenantId: OTHER_ORG,
    name: 'Other Cafe Branch',
    code: 'OTHER-1',
  });
});

afterAll(async () => {
  await db().delete(branches).where(eq(branches.id, OTHER_BRANCH));
  await db().delete(organizations).where(eq(organizations.id, OTHER_ORG));
  await closeDb();
});

describe('public organisation page', () => {
  it('finds an organisation by its slug', async () => {
    const org = await getOrganizationBySlug(db(), 'demo-cafe-group');
    expect(org?.id).toBe(SEED.org);
    expect(org?.name).toBe('Demo Cafe Group');
  });

  it('returns nothing for an unknown slug', async () => {
    expect(await getOrganizationBySlug(db(), 'no-such-cafe')).toBeNull();
  });

  it('lists only the branches of that organisation', async () => {
    const org = await getOrganizationBySlug(db(), 'demo-cafe-group');
    const list = await listPublicBranches(db(), org!.id);

    const ids = list.map((branch) => branch.id);
    expect(ids).toContain(SEED.branchMaadi);
    expect(ids).toContain(SEED.branchZayed);
    expect(ids).not.toContain(OTHER_BRANCH);
  });

  it('never returns another organisation branches, even for the other slug', async () => {
    const other = await getOrganizationBySlug(db(), 'other-cafe');
    const list = await listPublicBranches(db(), other!.id);

    expect(list.map((branch) => branch.id)).toEqual([OTHER_BRANCH]);
  });

  it('hides an inactive organisation from the public site', async () => {
    await db().update(organizations).set({ isActive: false }).where(eq(organizations.id, OTHER_ORG));
    expect(await getOrganizationBySlug(db(), 'other-cafe')).toBeNull();
    await db().update(organizations).set({ isActive: true }).where(eq(organizations.id, OTHER_ORG));
  });

  it('puts open branches before closed ones', async () => {
    await db().update(branches).set({ isActive: false }).where(eq(branches.id, SEED.branchMaadi));
    const list = await listPublicBranches(db(), SEED.org);
    await db().update(branches).set({ isActive: true }).where(eq(branches.id, SEED.branchMaadi));

    const firstClosed = list.findIndex((branch) => !branch.isActive);
    const lastOpen = list.map((branch) => branch.isActive).lastIndexOf(true);
    expect(firstClosed).toBeGreaterThan(lastOpen);
  });
});

describe('pickup display', () => {
  it('lists only orders that are ready, and never a customer detail', async () => {
    const { orders } = await import('@/db/schema');
    const { listPickupOrders } = await import('@/server/services/public-site');

    await db().insert(orders).values([
      {
        tenantId: SEED.org,
        branchId: SEED.branchZayed,
        orderNumber: 9001,
        idempotencyKey: 'pickup-test-9001',
        requestHash: 'pickup-test-hash-9001',
        status: 'READY',
        source: 'WEBSITE',
        serviceType: 'TAKEAWAY',
        currency: 'EGP',
        subtotalMinor: 1000,
        discountMinor: 0,
        taxMinor: 0,
        serviceChargeMinor: 0,
        totalMinor: 1000,
        customerName: 'Must Not Appear',
        customerPhone: '+201000000009',
      },
      {
        tenantId: SEED.org,
        branchId: SEED.branchZayed,
        orderNumber: 9002,
        idempotencyKey: 'pickup-test-9002',
        requestHash: 'pickup-test-hash-9002',
        status: 'IN_PREP',
        source: 'WEBSITE',
        serviceType: 'TAKEAWAY',
        currency: 'EGP',
        subtotalMinor: 1000,
        discountMinor: 0,
        taxMinor: 0,
        serviceChargeMinor: 0,
        totalMinor: 1000,
      },
    ]);

    const ready = await listPickupOrders(db(), SEED.branchZayed);
    const numbers = ready.map((order) => order.orderNumber);
    expect(numbers).toContain(9001);
    expect(numbers).not.toContain(9002);

    const serialised = JSON.stringify(ready);
    expect(serialised).not.toContain('Must Not Appear');
    expect(serialised).not.toContain('+201000000009');
    expect(Object.keys(ready[0] ?? {})).toEqual(['orderNumber', 'readyAt']);
  });
});
