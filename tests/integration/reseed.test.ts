import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';

import { auditLogs, users } from '@/db/schema';
import { resetDemoData, seedDemoData } from '@/db/seed-data';
import { writeAuditLog } from '@/server/services/audit';
import { closeDb, db, seed } from '../helpers/db';

/**
 * Recreating the demo data.
 *
 * The reset is the one place allowed to delete rows the rest of the system keeps
 * forever, and it has to keep working on a database that has been used: an audit
 * trail that names a platform administrator, a shift, a sale. A reset that throws
 * is a fresh start nobody can make.
 */
const PLATFORM_ADMIN = '00000000-0000-4000-8000-00000000fa01';

beforeAll(async () => {
  await seed();
});
afterAll(async () => {
  await db().delete(users).where(eq(users.id, PLATFORM_ADMIN));
  await closeDb();
});

describe('recreating the demo data', () => {
  it('survives an audit trail that names a platform administrator', async () => {
    await db()
      .insert(users)
      .values({
        id: PLATFORM_ADMIN,
        email: 'platform@demo.local',
        fullName: 'Platform Admin',
        passwordHash: 'x',
        isPlatformAdmin: true,
      })
      .onConflictDoNothing();

    // Deleting that account would null its audit rows, and the append-only rule
    // refuses an update - which is exactly what used to break the reseed.
    await writeAuditLog(db(), {
      tenantId: '00000000-0000-4000-8000-000000000001',
      actorUserId: PLATFORM_ADMIN,
      actorRole: 'PLATFORM_ADMIN',
      action: 'test.audit',
      entityType: 'user',
      entityId: PLATFORM_ADMIN,
    });

    await expect(resetDemoData(db())).resolves.toBeUndefined();
    const left = await db().select().from(auditLogs).where(eq(auditLogs.actorUserId, PLATFORM_ADMIN));
    expect(left).toHaveLength(0);

    // Put the demo data back for whatever runs after this file.
    await seedDemoData(db());
  });
});
