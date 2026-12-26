import { drizzle as drizzleNode } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzleNeon } from 'drizzle-orm/neon-serverless';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { Pool as NodePgPool } from 'pg';
import { Pool as NeonPool, neonConfig } from '@neondatabase/serverless';
import * as schema from './schema';
import { requireEnv } from '@/lib/load-env';

/**
 * Database access.
 *
 * Two drivers, one shape:
 *
 * - **Neon serverless (WebSocket pool)** in production. The HTTP driver
 *   (`neon-http`) cannot run interactive transactions, and order creation needs
 *   several statements plus row locks inside one transaction. The WebSocket
 *   pool gives a real session per transaction over Neon's PgBouncer endpoint,
 *   which is what `SELECT ... FOR UPDATE` and `UPDATE ... WHERE quantity >= x`
 *   require. Use the pooled (`-pooler`) host so serverless invocations reuse
 *   connections instead of opening one each.
 * - **node-postgres** for local development and the test suite.
 * - **PGlite** for the cafe's own machine: a real Postgres compiled to WebAssembly,
 *   embedded in this process. There is no database service to install, no port to
 *   open and nothing to restart, which is what "works with the internet unplugged"
 *   needs. Same schema, same migrations, same SQL.
 *
 * Both produce a Drizzle `PgDatabase`, which is the type every service accepts,
 * so no service has to know which driver is in play.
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

export type DriverName = 'neon' | 'pg' | 'pglite';

export interface DbHandle {
  readonly db: Database;
  readonly driver: DriverName;
  readonly close: () => Promise<void>;
}

export function detectDriver(url: string): DriverName {
  const configured = process.env.DATABASE_DRIVER?.trim().toLowerCase();
  if (configured === 'neon' || configured === 'pg' || configured === 'pglite') return configured;
  // A local install sets PGLITE_DIR and nothing else; the URL is then unused.
  if (process.env.PGLITE_DIR?.trim()) return 'pglite';
  if (url.startsWith('pglite:')) return 'pglite';
  return /neon\.tech|neon\.build/i.test(url) ? 'neon' : 'pg';
}

export function createDbHandle(url: string, driver: DriverName = detectDriver(url)): DbHandle {
  if (driver === 'pglite') {
    // One writer, one process: the till, the kitchen and the display all talk to
    // this same embedded database through the same Next.js server.
    const dataDir = process.env.PGLITE_DIR?.trim() || url.replace(/^pglite:/, '');
    const client = new PGlite(dataDir);
    const db = drizzlePglite({ client, schema }) as unknown as Database;
    return {
      db,
      driver,
      close: async () => {
        await client.close();
      },
    };
  }

  if (driver === 'neon') {
    // Node 22 ships a global WebSocket; on older runtimes the `ws` package must
    // be provided here instead.
    if (!neonConfig.webSocketConstructor && typeof WebSocket !== 'undefined') {
      neonConfig.webSocketConstructor = WebSocket as unknown as typeof neonConfig.webSocketConstructor;
    }
    const pool = new NeonPool({ connectionString: url });
    const db = drizzleNeon({ client: pool, schema }) as unknown as Database;
    return {
      db,
      driver,
      close: async () => {
        await pool.end();
      },
    };
  }

  const pool = new NodePgPool({
    connectionString: url,
    max: Number.parseInt(process.env.PG_POOL_MAX ?? '10', 10),
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
  });
  const db = drizzleNode({ client: pool, schema }) as unknown as Database;
  return {
    db,
    driver,
    close: async () => {
      await pool.end();
    },
  };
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
