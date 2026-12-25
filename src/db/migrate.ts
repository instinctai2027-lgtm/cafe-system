import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDbHandle } from './index';
import { loadEnvFiles, requireEnv } from '@/lib/load-env';

/**
 * Applies `drizzle/*.sql` in order.
 *
 * Run with `npm run db:migrate` for the database in DATABASE_URL, or
 * `DATABASE_URL=... npm run db:migrate` for a specific one. The same function
 * is used by the test suite, so tests run against exactly the migrations that
 * production will.
 */
export async function runMigrations(databaseUrl: string): Promise<void> {
  const handle = createDbHandle(databaseUrl, 'pg');
  try {
    await migrate(handle.db as unknown as Parameters<typeof migrate>[0], {
      migrationsFolder: './drizzle',
    });
  } finally {
    await handle.close();
  }
}

async function main(): Promise<void> {
  loadEnvFiles();
  const url = requireEnv('DATABASE_URL');
  const redacted = url.replace(/\/\/[^@]*@/, '//***@');
  console.log(`Applying migrations to ${redacted}`);
  await runMigrations(url);
  console.log('Migrations applied.');
}

const isDirectRun = process.argv[1]?.includes('migrate') ?? false;
if (isDirectRun) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
