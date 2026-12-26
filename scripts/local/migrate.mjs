import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { resolve } from 'node:path';
import { loadEnv, requireEnv, redact } from './env.mjs';

/** Applies pending migrations and exits. Used by setup and by hand. */
loadEnv();
const databaseUrl = requireEnv('DATABASE_URL');
const client = new pg.Client({ connectionString: databaseUrl });
await client.connect();
try {
  await migrate(drizzle(client), { migrationsFolder: resolve(process.cwd(), 'drizzle') });
  console.log(`migrations applied to ${redact(databaseUrl)}`);
} finally {
  await client.end();
}
