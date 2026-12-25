import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '@/db';
import {
  auditLogs,
  branchProductOverrides,
  branches,
  categories,
  diningTables,
  discountCodeRedemptions,
  discountCodes,
  inventoryItems,
  inventoryLedger,
  modifierGroups,
  modifiers,
  orderItems,
  orders,
  organizations,
  outboxEvents,
  payments,
  productModifierGroups,
  products,
  recipes,
  sessions,
  shifts,
  userBranches,
  userRoles,
  users,
  webhookDeliveries,
  webhookEndpoints,
} from '@/db/schema';

/**
 * Removing a whole organisation.
 *
 * The order below is the one the seed reset already proves: children before
 * parents, and the two tables that reject deletes (the append-only ledger and
 * the audit log) are opened deliberately inside this transaction, which is the
 * only thing allowed to do that.
 *
 * This exists because the demo tenant cannot be left on a public URL once a real
 * cafe is near it: it carries shared demo logins and printed QR tokens.
 */
export async function purgeTenant(db: Database, tenantId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local app.allow_ledger_mutation = 'on'`);
    await tx.delete(webhookDeliveries).where(eq(webhookDeliveries.tenantId, tenantId));
    await tx.delete(webhookEndpoints).where(eq(webhookEndpoints.tenantId, tenantId));
    await tx.delete(outboxEvents).where(eq(outboxEvents.tenantId, tenantId));
    await tx.delete(payments).where(eq(payments.tenantId, tenantId));
    await tx.delete(inventoryLedger).where(eq(inventoryLedger.tenantId, tenantId));
    await tx.delete(orderItems).where(eq(orderItems.tenantId, tenantId));
    await tx.delete(orders).where(eq(orders.tenantId, tenantId));
    await tx.delete(discountCodeRedemptions).where(eq(discountCodeRedemptions.tenantId, tenantId));
    await tx.delete(discountCodes).where(eq(discountCodes.tenantId, tenantId));
    await tx.delete(shifts).where(eq(shifts.tenantId, tenantId));
    await tx.delete(recipes).where(eq(recipes.tenantId, tenantId));
    await tx.delete(inventoryItems).where(eq(inventoryItems.tenantId, tenantId));
    await tx.delete(branchProductOverrides).where(eq(branchProductOverrides.tenantId, tenantId));
    await tx.delete(productModifierGroups).where(eq(productModifierGroups.tenantId, tenantId));
    await tx.delete(modifiers).where(eq(modifiers.tenantId, tenantId));
    await tx.delete(modifierGroups).where(eq(modifierGroups.tenantId, tenantId));
    await tx.delete(products).where(eq(products.tenantId, tenantId));
    await tx.delete(categories).where(eq(categories.tenantId, tenantId));
    await tx.delete(diningTables).where(eq(diningTables.tenantId, tenantId));
    await tx.execute(sql`select set_config('app.audit_prune', 'on', true)`);
    await tx.delete(auditLogs).where(eq(auditLogs.tenantId, tenantId));
    await tx.delete(sessions).where(eq(sessions.tenantId, tenantId));
    await tx.delete(userRoles).where(eq(userRoles.tenantId, tenantId));
    await tx.delete(userBranches).where(eq(userBranches.tenantId, tenantId));
    await tx.delete(users).where(eq(users.tenantId, tenantId));
    await tx.delete(branches).where(eq(branches.tenantId, tenantId));
    await tx.delete(organizations).where(eq(organizations.id, tenantId));
  });
}

/** How much of the tenant is still there, so a purge can be proved rather than assumed. */
export async function countTenantRows(db: Database, tenantId: string): Promise<Record<string, number>> {
  const rows = await db.execute(sql`
    select
      (select count(*) from users where tenant_id = ${tenantId})::int as users,
      (select count(*) from branches where tenant_id = ${tenantId})::int as branches,
      (select count(*) from orders where tenant_id = ${tenantId})::int as orders,
      (select count(*) from products where tenant_id = ${tenantId})::int as products,
      (select count(*) from tables where tenant_id = ${tenantId})::int as tables,
      (select count(*) from audit_logs where tenant_id = ${tenantId})::int as audit_rows
  `);
  const result = (rows as unknown as { rows: Record<string, number>[] }).rows?.[0] ?? {};
  return result;
}

export async function findOrganizationBySlug(db: Database, slug: string) {
  const rows = await db
    .select({ id: organizations.id, name: organizations.name, slug: organizations.slug })
    .from(organizations)
    .where(eq(organizations.slug, slug))
    .limit(1);
  return rows[0] ?? null;
}

export async function emailTaken(db: Database, email: string): Promise<boolean> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(and(sql`lower(${users.email}) = ${email.toLowerCase()}`))
    .limit(1);
  return Boolean(rows[0]);
}
