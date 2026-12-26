import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import { createDbHandle } from '@/db';
import { writeSystemEvent } from '@/server/services/audit';

async function main() {
  const url = readFileSync('/tmp/dburl.txt', 'utf8').trim();
  const handle = createDbHandle(url) as any;
  const db: any = handle.db;
  const org = (await db.execute(sql`select id, name from organizations order by created_at limit 1`)).rows[0] as
    | { id: string; name: string }
    | undefined;
  if (!org) throw new Error('no organisation');
  await writeSystemEvent(db, {
    tenantId: org.id,
    entityType: 'system',
    entityId: 'demo-data-purge',
    note: 'Demo data removed at the owner request: all staff accounts except the owner, orders and their items, payments, discount codes and redemptions, order-linked inventory movements, shifts, sessions, display state, demo customers with wallets and loyalty rows, and the previous audit chain. Organisation, branches, tables, menu, modifiers and inventory items were kept.',
    metadata: { kept: ['organization', 'branches', 'tables', 'menu', 'modifiers', 'inventory items'] },
  });
  const chain = await db.execute(sql`select count(*)::int as n, count(prev_hash)::int as with_prev from audit_logs`);
  console.log('CHAIN', JSON.stringify(chain.rows[0]));
  const owner = await db.execute(sql`select email, is_active, password_hash is not null as has_pw from users where lower(email)='dodothegamer2@gmail.com'`);
  console.log('OWNER', JSON.stringify(owner.rows[0]));
  await handle.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
