import { drizzle } from 'drizzle-orm/node-postgres';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { Pool } from 'pg';
import * as schema from './schema';
import { requireEnv } from '@/lib/load-env';

/**
 * Database access: PostgreSQL through node-postgres, addressed by DATABASE_URL.
 * The same driver serves a local server, the tests and a hosted Postgres.
 */
export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

/** The transaction handle Drizzle hands to a `db.transaction` callback. */
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/**
 * Anything that can run queries: the pooled database or an open transaction.
 * Services take a `Db` so they can be called inside or outside a transaction.
 */
export interface Db {
  select: Database['select'];
  insert: Database['insert'];
  update: Database['update'];
  delete: Database['delete'];
  execute: Database['execute'];
}

export interface DbHandle {
  readonly db: Database;
  readonly close: () => Promise<void>;
}

export function createDbHandle(url: string): DbHandle {
  const pool = new Pool({
    connectionString: url,
    max: Number.parseInt(process.env.PG_POOL_MAX ?? '10', 10),
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
  });
  // An idle client dropped by a PostgreSQL restart must not crash the process:
  // the pool discards it and opens a new one on the next query.
  pool.on('error', (error) => console.error('[db] idle connection lost:', error.message));
  const db = drizzle({ client: pool, schema }) as unknown as Database;
  return { db, close: () => pool.end() };
}

let singleton: DbHandle | null = null;

/** Lazily created process-wide handle for the app runtime. */
export function getDbHandle(): DbHandle {
  if (!singleton) {
    singleton = createDbHandle(requireEnv('DATABASE_URL'));
  }
  return singleton;
}

export function getDb(): Database {
  return getDbHandle().db;
}

export { schema };

/**
 * Run `fn` in a transaction.
 *
 * Read committed is the right default here: inventory safety comes from the
 * conditional `UPDATE ... WHERE quantity_milli >= needed` and from row locks,
 * not from a coarser isolation level that would abort unrelated work. Callers
 * that need stricter semantics can pass an isolation level.
 */
export async function withTransaction<T>(
  db: Database,
  fn: (tx: Tx) => Promise<T>,
  options: { isolationLevel?: 'read committed' | 'repeatable read' | 'serializable' } = {},
): Promise<T> {
  return db.transaction(fn, { isolationLevel: options.isolationLevel ?? 'read committed' });
}
