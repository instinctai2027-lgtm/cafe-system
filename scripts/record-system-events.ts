/**
 * Records changes that were made straight in the database as audit system events.
 *
 * Usage: DATABASE_URL=... npx tsx scripts/record-system-events.ts
 *
 * Nothing here edits history. Each event is appended to the organisation's audit
 * chain as a new entry (actor null, role SYSTEM) that says what was added, when
 * it was added and why. Running it twice adds nothing: an event whose entity id
 * and note already exist is skipped.
 */
import { and, eq } from 'drizzle-orm';

import { createDbHandle } from '@/db';
import { auditLogs } from '@/db/schema';
import { SYSTEM_EVENT_ACTION, writeSystemEvent } from '@/server/services/audit';

const TENANT = '00000000-0000-4000-8000-000000000001';

const EVENTS = [
  {
    entityType: 'roles',
    entityId: 'OWNER',
    note: 'The OWNER role row was added directly to the database on 2026-12-26 so the owner account could exist; the seed creates it, migrations do not.',
    metadata: { table: 'roles', row: 'code=OWNER', reason: 'owner account bootstrap' },
  },
  {
    entityType: 'users',
    entityId: 'dodothegamer2@gmail.com',
    note: 'The owner account dodothegamer2@gmail.com was created directly in the database on 2026-12-26 with a temporary password and must_change_password, at the owner request.',
    metadata: { table: 'users', role: 'OWNER', branch: null, mustChangePassword: true },
  },
  {
    entityType: 'customers',
    entityId: 'CVERIFY00000000001',
    note: 'A verification customer (عميل تحقق, +201555999888) was created directly in the database on 2026-12-26 to check the deployed customer pages, with a wallet balance and a session. No order was placed.',
    metadata: { table: 'customers', phone: '+201555999888', purpose: 'deployment verification' },
  },
  {
    entityType: 'inventory_items',
    entityId: 'branch:00000000-0000-4000-8000-000000000011',
    note: 'Seven inventory items were created directly in the database for the Sheikh Zayed demo branch on 2026-12-26, mirroring the Maadi branch quantities, so an online order can be placed end to end on demo data. No real cafe data was touched.',
    metadata: {
      table: 'inventory_items',
      branch: 'Sheikh Zayed',
      items: ['Cheesecake slice', 'Sandwich bread', 'Orange', 'Water bottle', 'Vanilla syrup', 'Croissant', 'Oat milk'],
      purpose: 'demo data so the customer ordering flow can be verified',
    },
  },
] as const;

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const handle = createDbHandle(url, 'pg');

  try {
    for (const event of EVENTS) {
      const existing = await handle.db
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.tenantId, TENANT),
            eq(auditLogs.action, SYSTEM_EVENT_ACTION),
            eq(auditLogs.entityId, event.entityId),
          ),
        )
        .limit(1);

      if (existing[0]) {
        console.log(`skip ${event.entityType}/${event.entityId}: already recorded`);
        continue;
      }

      await writeSystemEvent(handle.db, {
        tenantId: TENANT,
        entityType: event.entityType,
        entityId: event.entityId,
        note: event.note,
        metadata: event.metadata,
      });
      console.log(`recorded ${event.entityType}/${event.entityId}`);
    }

    const rows = await handle.db
      .select({ entityId: auditLogs.entityId, createdAt: auditLogs.createdAt, prevHash: auditLogs.prevHash })
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, TENANT), eq(auditLogs.action, SYSTEM_EVENT_ACTION)))
      .orderBy(auditLogs.createdAt);
    console.log(`system events in the chain: ${rows.length}`);
    for (const row of rows) {
      console.log(` - ${row.entityId} at ${row.createdAt.toISOString()} chained: ${row.prevHash ? 'yes' : 'chain start'}`);
    }
  } finally {
    await handle.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
