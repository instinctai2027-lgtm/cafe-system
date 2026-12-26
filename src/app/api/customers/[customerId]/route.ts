import { and, eq } from 'drizzle-orm';

import { getDb } from '@/db';
import { customers, loyaltyAccounts, wallets } from '@/db/schema';
import { requireActorFromRequest, resolveTenantScope } from '@/server/auth/actor';
import { assertCan } from '@/server/auth/actor';
import { errors } from '@/server/errors';
import { jsonOk, route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * What the till needs to know about the customer in front of it: the wallet
 * balance and the points, so it can say "not enough" before taking the money.
 */
export const GET = route(async (request: Request, context: { params: Promise<{ customerId: string }> }) => {
  const { customerId } = await context.params;
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  assertCan(actor, 'customer:read');
  const tenantId = resolveTenantScope(actor, actor.tenantId);

  const rows = await db
    .select({ id: customers.id, name: customers.name, phone: customers.phone })
    .from(customers)
    .where(and(eq(customers.id, customerId), eq(customers.tenantId, tenantId)))
    .limit(1);
  if (!rows[0]) throw errors.notFound('Customer not found.');

  const walletRows = await db
    .select({ balanceMinor: wallets.balanceMinor, currency: wallets.currency })
    .from(wallets)
    .where(and(eq(wallets.tenantId, tenantId), eq(wallets.customerId, customerId)))
    .limit(1);
  const pointRows = await db
    .select({ points: loyaltyAccounts.pointsBalance })
    .from(loyaltyAccounts)
    .where(and(eq(loyaltyAccounts.tenantId, tenantId), eq(loyaltyAccounts.customerId, customerId)))
    .limit(1);

  return jsonOk({
    customer: rows[0],
    walletBalanceMinor: walletRows[0]?.balanceMinor ?? 0,
    currency: walletRows[0]?.currency ?? 'EGP',
    points: pointRows[0]?.points ?? 0,
  });
});
