/**
 * One-off: empty the hosted database down to one owner account, keeping the
 * organisation, its branches, tables, menu, modifiers and inventory items.
 *
 * Removes: every other account, orders and their items, payments, order
 * discounts, discount codes and their redemptions, order-linked inventory
 * movements, shifts, sessions, display state, demo customers with wallets and
 * loyalty rows, and the whole audit chain (restarted with one system event).
 *
 * Dry run by default. Pass --apply to commit.
 */
import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { createDbHandle } from '@/db';
import { writeSystemEvent } from '@/server/services/audit';

const url = readFileSync('/tmp/dburl.txt', 'utf8').trim();
const apply = process.argv.includes('--apply');
const OWNER_EMAIL = 'dodothegamer2@gmail.com';

const TABLES = [
  'organizations', 'branches', 'tables', 'categories', 'products', 'modifiers', 'modifier_groups',
  'product_modifier_groups', 'recipes', 'inventory_items', 'inventory_ledger',
  'users', 'sessions', 'user_roles', 'user_branches',
  'customers', 'wallets', 'wallet_transactions', 'loyalty_accounts', 'loyalty_transactions',
  'orders', 'order_items', 'payments', 'order_discounts',
  'discount_codes', 'discount_code_redemptions',
  'shifts', 'display_state', 'manager_calls', 'audit_logs',
];

const handle = createDbHandle(url) as any;
const db: any = handle.db;

async function counts(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const t of TABLES) {
    const r = await db.execute(sql.raw(`select count(*)::int as n from ${t}`));
    out[t] = Number((r.rows[0] as { n: number }).n);
  }
  return out;
}

async function main() {
  const before = await counts();
  console.log('BEFORE', JSON.stringify(before));

  const STEPS: string[] = [
    'delete from wallet_transactions',
    'delete from wallets',
    'delete from loyalty_transactions',
    'delete from loyalty_accounts',
    'delete from customer_otps',
    'delete from customer_sessions',
    'delete from order_discounts',
    'delete from discount_code_redemptions',
    'delete from discount_codes',
    'alter table inventory_ledger disable trigger inventory_ledger_no_update_delete',
  'delete from inventory_ledger where order_id is not null',
  'alter table inventory_ledger enable trigger inventory_ledger_no_update_delete',
    'delete from payments',
    'delete from order_items',
    'delete from orders',
    'delete from shifts',
    'delete from manager_calls',
    'delete from alert_state',
    'delete from health_samples',
    'delete from error_events',
    'delete from login_attempts',
    'delete from rate_limits',
    'delete from outbox_events',
    'delete from webhook_deliveries',
    'delete from message_recipients',
    'delete from message_campaigns',
    'delete from display_state',
    'delete from customers',
    'delete from sessions',
    `delete from user_roles where user_id in (select id from users where lower(email) <> '${OWNER_EMAIL}')`,
    `delete from user_branches where user_id in (select id from users where lower(email) <> '${OWNER_EMAIL}')`,
    `delete from users where lower(email) <> '${OWNER_EMAIL}'`,
    'alter table audit_logs disable trigger audit_logs_append_only',
    'delete from audit_logs',
    'alter table audit_logs enable trigger audit_logs_append_only',
  ];

  if (!apply) {
    console.log('DRY RUN - no changes. Steps:', STEPS.length);
    await handle.close();
    process.exit(0);
  }

  const orgRows = await db.execute(sql`select id, name, slug from organizations order by created_at limit 1`);
  const org = orgRows.rows[0] as { id: string; name: string; slug: string } | undefined;
  if (!org) throw new Error('No organisation found - refusing to purge.');

  const ownerRows = await db.execute(
    sql`select id, email, is_active, password_hash is not null as has_pw from users where lower(email) = ${OWNER_EMAIL}`,
  );
  const owner = ownerRows.rows[0] as { id: string; email: string; is_active: boolean; has_pw: boolean } | undefined;
  if (!owner) throw new Error('Owner account not found - refusing to purge.');

  await db.transaction(async (tx: any) => {
    for (const step of STEPS) await tx.execute(sql.raw(step));
  });

  await writeSystemEvent(db, {
    tenantId: org.id,
    entityType: 'system',
    entityId: 'demo-data-purge',
    note: 'Demo data removed on the owner request: all staff accounts except the owner, orders and items, payments, discounts, order-linked inventory movements, shifts, sessions, display state, demo customers, and the previous audit chain.',
    metadata: { before, purgedBy: 'owner request', kept: ['organization', 'branches', 'tables', 'menu', 'inventory items'] },
  });

  const after = await counts();
  console.log('AFTER', JSON.stringify(after));
  const chain = await db.execute(sql`select count(*)::int as n, count(prev_hash)::int as with_prev from audit_logs`);
  console.log('CHAIN', JSON.stringify(chain.rows[0]));
  const ownerAfter = await db.execute(
    sql`select email, is_active, must_change_password, password_hash is not null as has_pw from users where lower(email) = ${OWNER_EMAIL}`,
  );
  console.log('OWNER', JSON.stringify(ownerAfter.rows[0]));
  await handle.close();

}

main().catch((err) => { console.error(err); process.exit(1); });
