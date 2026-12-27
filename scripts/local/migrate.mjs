import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { resolve } from 'node:path';
import { loadEnv, requireEnv, redact } from './env.mjs';

/** Creates the database if it is missing, applies pending migrations and exits. */
loadEnv();
const databaseUrl = requireEnv('DATABASE_URL');
const dbName = decodeURIComponent(new URL(databaseUrl).pathname.slice(1));
const adminUrl = new URL(databaseUrl);
adminUrl.pathname = '/postgres';
const admin = new pg.Client({ connectionString: adminUrl.toString() });
try {
  await admin.connect();
  const { rowCount } = await admin.query('select 1 from pg_database where datname = $1', [dbName]);
  if (!rowCount) {
    await admin.query(`create database "${dbName.replace(/"/g, '""')}"`);
    console.log(`created database ${dbName}`);
  }
} catch (error) {
  // A role without access to "postgres" can still migrate an existing database.
  console.warn(`could not check for the database: ${error.message}`);
} finally {
  await admin.end().catch(() => {});
}

const client = new pg.Client({ connectionString: databaseUrl });
await client.connect();
try {
  await migrate(drizzle(client), { migrationsFolder: resolve(process.cwd(), 'drizzle') });
  console.log(`migrations applied to ${redact(databaseUrl)}`);
} finally {
  await client.end();
}
