import { and, asc, desc, eq } from 'drizzle-orm';

import type { Db } from '@/db';
import { branches, orders, organizations } from '@/db/schema';

/**
 * Read models for the public customer site.
 *
 * The rule the whole site hangs on: an organisation is identified by its slug in
 * the address, and a branch by its id in the address. Nothing here accepts a
 * tenant from a query string, so a visitor cannot ask for one cafe's menu while
 * carrying another cafe's identifier.
 */

export interface PublicOrganization {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly currency: string;
}

/** An active branch by id, with the tenant it belongs to. */
export async function getBranchForPublicSite(
  db: Db,
  branchId: string,
): Promise<{ id: string; tenantId: string; name: string } | null> {
  const rows = await db
    .select({ id: branches.id, tenantId: branches.tenantId, name: branches.name })
    .from(branches)
    .where(and(eq(branches.id, branchId), eq(branches.isActive, true)))
    .limit(1);
  return rows[0] ?? null;
}

export interface PublicBranch {
  readonly id: string;
  readonly name: string;
  readonly address: string | null;
  readonly isActive: boolean;
}

/** An active organisation by its public slug, or null when there is none. */
export async function getOrganizationBySlug(
  db: Db,
  slug: string,
): Promise<PublicOrganization | null> {
  const rows = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      slug: organizations.slug,
      currency: organizations.currency,
    })
    .from(organizations)
    .where(and(eq(organizations.slug, slug), eq(organizations.isActive, true)))
    .limit(1);

  return rows[0] ?? null;
}

/**
 * Every branch of one organisation, open ones first.
 *
 * Scoped by tenant on purpose: this is the only place a customer sees a list of
 * branches, and a list that could include another cafe's branch would be the
 * tenant leak the whole design avoids.
 */
export async function listPublicBranches(db: Db, tenantId: string): Promise<PublicBranch[]> {
  return db
    .select({
      id: branches.id,
      name: branches.name,
      address: branches.address,
      isActive: branches.isActive,
    })
    .from(branches)
    .where(eq(branches.tenantId, tenantId))
    // Open branches first, then alphabetical, so a closed branch never sits at
    // the top of the list as if it were the recommended one.
    .orderBy(desc(branches.isActive), asc(branches.name));
}

/**
 * Every cafe on this site, each with its branches.
 *
 * The public front door lists what a visitor can actually walk into, so it reads
 * the same tables as the branch page: active organisations, active branches. Only
 * public fields leave here - a name, a slug, an address - and never a tenant id
 * from the request.
 */
export interface PublicCafe {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly branches: PublicBranch[];
}

export async function listPublicCafes(db: Db): Promise<PublicCafe[]> {
  const organizations_ = await db
    .select({ id: organizations.id, name: organizations.name, slug: organizations.slug })
    .from(organizations)
    .where(eq(organizations.isActive, true))
    .orderBy(asc(organizations.name));

  if (organizations_.length === 0) return [];

  const branchRows = await db
    .select({
      tenantId: branches.tenantId,
      id: branches.id,
      name: branches.name,
      address: branches.address,
      isActive: branches.isActive,
    })
    .from(branches)
    .orderBy(desc(branches.isActive), asc(branches.name));

  return organizations_.map((organization) => ({
    ...organization,
    branches: branchRows
      .filter((branch) => branch.tenantId === organization.id)
      .map(({ id, name, address, isActive }) => ({ id, name, address, isActive })),
  }));
}

/**
 * Orders that are ready to be collected, for the pickup screen.
 *
 * Only the order number, the branch and how long it has been waiting: a screen
 * on the wall of a cafe must never show a name, a phone number or an amount.
 */
export interface PickupOrder {
  readonly orderNumber: number;
  readonly readyAt: string | null;
}

export async function listPickupOrders(db: Db, branchId: string): Promise<PickupOrder[]> {
  const rows = await db
    .select({ orderNumber: orders.orderNumber, updatedAt: orders.updatedAt })
    .from(orders)
    .where(and(eq(orders.branchId, branchId), eq(orders.status, 'READY')))
    .orderBy(asc(orders.updatedAt))
    .limit(60);

  return rows.map((row) => ({
    orderNumber: row.orderNumber,
    readyAt: row.updatedAt ? row.updatedAt.toISOString() : null,
  }));
}
