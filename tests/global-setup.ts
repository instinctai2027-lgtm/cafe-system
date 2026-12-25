import { Client } from 'pg';
import { runMigrations } from '@/db/migrate';
import { loadEnvFiles } from '@/lib/load-env';

/**
 * Runs once per `vitest` invocation: drops and recreates the test schema, then
 * applies the real migrations, so the suite always runs against the same DDL
 * the app ships with.
 */
export default async function globalSetup(): Promise<void> {
  loadEnvFiles();
  (process.env as Record<string, string | undefined>).NODE_ENV = 'test';
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error('TEST_DATABASE_URL is required for the test suite (see .env.example).');
  }
  if (!/localhost|127\.0\.0\.1|::1/.test(url)) {
    throw new Error('Refusing to run the destructive test setup against a non-local database.');
  }

  const client = new Client({ connectionString: url });
  await client.connect();
  await client.query('drop schema if exists public cascade');
  // Drizzle keeps its migration journal in its own schema; if that survives,
  // the migrator believes the database is already up to date.
  await client.query('drop schema if exists drizzle cascade');
  await client.query('create schema public');
  await client.end();

  await runMigrations(url);
}
