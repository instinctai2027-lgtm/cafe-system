import { eq } from 'drizzle-orm';
import { createDbHandle } from './index';
import { organizations } from './schema';
import { seedDemoData } from './seed-data';
import { loadEnvFiles, requireEnv } from '@/lib/load-env';

/**
 * Seed CLI.
 *
 * `npm run db:seed` is safe to run repeatedly: it refuses to seed a production
 * database unless SEED_ALLOW_PRODUCTION=true, and it tells you when the demo
 * data is already there instead of creating a second copy. `--force` wipes and
 * recreates the demo organization only.
 */
async function main(): Promise<void> {
  loadEnvFiles();
  const url = requireEnv('DATABASE_URL');
  const force = process.argv.includes('--force');
  const nodeEnv = process.env.NODE_ENV ?? 'development';

  if (nodeEnv === 'production' && process.env.SEED_ALLOW_PRODUCTION !== 'true') {
    console.error('Refusing to seed: NODE_ENV=production. Set SEED_ALLOW_PRODUCTION=true to override.');
    process.exitCode = 1;
    return;
  }
  if (/neon\.tech/i.test(url) && process.env.SEED_ALLOW_PRODUCTION !== 'true') {
    console.error('Refusing to seed a hosted database. Set SEED_ALLOW_PRODUCTION=true to override.');
    process.exitCode = 1;
    return;
  }

  const handle = createDbHandle(url);
  try {
    const existing = await handle.db
      .select({ id: organizations.id })
      .from(organizations)
      .where(eq(organizations.slug, 'demo-cafe-group'))
      .limit(1);

    if (existing[0] && !force) {
      console.log('Demo data already present. Nothing to do (use --force to recreate it).');
      return;
    }

    const summary = await seedDemoData(handle.db);
    console.log('Seeded demo data.');
    console.log(`  organization : ${summary.organizationId}`);
    console.log(`  branches     : Maadi ${summary.branches.maadi} | Sheikh Zayed ${summary.branches.zayed}`);
    console.log(`  users        : ${Object.keys(summary.users).length} (every role)`);
    console.log(`  password     : ${summary.password}  (all demo users)`);
    console.log(`  manager PIN  : ${summary.managerPin}`);
    console.log(`  table QR     : ${summary.tableTokens.maadiT1} (Maadi T1)`);
    console.log(`  kiosk token  : ${summary.kioskToken}`);
  } finally {
    await handle.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
