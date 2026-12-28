import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { loadEnv, requireEnv, redact } from './env.mjs';

/**
 * Starts the cafe system as a local server.
 *
 * Order matters and nothing is skipped: wait for Postgres, create the database
 * if it does not exist yet, apply pending migrations, then start Next. The same
 * command is what a Windows service or Task Scheduler entry runs at boot, so a
 * power cut recovers without anyone typing anything.
 */
loadEnv();

const databaseUrl = requireEnv('DATABASE_URL');
const port = Number.parseInt(process.env.PORT ?? '3000', 10);
const host = process.env.HOST ?? '127.0.0.1';
const log = (...args) => console.log(new Date().toISOString(), ...args);

async function connectWithRetry(attempts = 30) {
  for (let i = 1; i <= attempts; i += 1) {
    const client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
    try {
      await client.connect();
      return client;
    } catch (error) {
      await client.end().catch(() => {});
      if (i === attempts) throw error;
      if (i === 1) log(`waiting for PostgreSQL at ${redact(databaseUrl)}`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  throw new Error('unreachable');
}

async function ensureDatabase() {
  const target = new URL(databaseUrl);
  const dbName = target.pathname.replace(/^\//, '');
  if (!dbName) return;
  const admin = new URL(databaseUrl);
  admin.pathname = '/postgres';
  const client = new pg.Client({ connectionString: admin.toString(), connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
  } catch {
    return; // No maintenance database access: migrations will report the real error.
  }
  try {
    const { rows } = await client.query('select 1 from pg_database where datname = $1', [dbName]);
    if (rows.length === 0) {
      await client.query(`create database "${dbName.replace(/"/g, '""')}"`);
      log(`created database ${dbName}`);
    }
  } finally {
    await client.end().catch(() => {});
  }
}

async function main() {
  await ensureDatabase();
  const client = await connectWithRetry();
  try {
    const db = drizzle(client);
    await migrate(db, { migrationsFolder: resolve(process.cwd(), 'drizzle') });
    log('migrations up to date');
  } finally {
    await client.end().catch(() => {});
  }

  const nextBin = resolve(process.cwd(), 'node_modules/next/dist/bin/next');
  if (!existsSync(nextBin)) {
    console.error('[error] next is not installed. Run: npm ci');
    process.exit(1);
  }
  if (!existsSync(resolve(process.cwd(), '.next/BUILD_ID'))) {
    console.error('[error] no production build found. Run: npm run build');
    process.exit(1);
  }

  log(`starting cafe system on http://${host}:${port}`);
  const child = spawn(process.execPath, [nextBin, 'start', '-H', host, '-p', String(port)], {
    stdio: 'inherit',
    env: { ...process.env, NODE_ENV: 'production' },
  });

  /**
   * The outbox drain.
   *
   * One machine in the cafe, no scheduler: the queue is drained at boot (a power
   * cut leaves events pending) and then once a minute. The endpoint is guarded by
   * the internal job secret, and every write route also drains after its own
   * response, so this loop is the safety net rather than the only path.
   */
  const jobSecret = process.env.INTERNAL_JOB_SECRET ?? '';
  const drainUrl = `http://${host}:${port}/api/internal/outbox/drain?limit=200`;
  let drainTimer = null;
  const drainOnce = async () => {
    if (!jobSecret) return;
    try {
      const response = await fetch(drainUrl, { method: 'POST', headers: { 'x-internal-secret': jobSecret } });
      if (response.ok) {
        const body = await response.json();
        const report = body?.data ?? {};
        if ((report.eventsFannedOut ?? 0) > 0 || (report.deliveriesAttempted ?? 0) > 0) {
          log('outbox drain', JSON.stringify(report));
        }
      } else {
        log(`outbox drain failed (${response.status})`);
      }
    } catch {
      // The server is still booting or restarting: the next tick retries.
    }
  };
  const startDrain = () => {
    if (!jobSecret) {
      log('outbox drain idle: INTERNAL_JOB_SECRET is not set');
      return;
    }
    // A boot after a power cut can have a whole evening queued: keep pulling
    // batches until the queue stops handing them back, then settle into the
    // once-a-minute tick.
    void (async () => {
      for (let round = 0; round < 20; round += 1) {
        await drainOnce();
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    })();
    drainTimer = setInterval(() => void drainOnce(), 60_000);
  };
  setTimeout(startDrain, 3_000).unref?.();

  const shutdown = (signal) => {
    log(`${signal} received, stopping`);
    if (drainTimer) clearInterval(drainTimer);
    child.kill(signal);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  child.on('exit', (code, signal) => {
    if (drainTimer) clearInterval(drainTimer);
    log(`server exited (code=${code ?? 'null'} signal=${signal ?? 'none'})`);
    process.exit(code ?? 1);
  });
}

main().catch((error) => {
  console.error('[fatal]', error instanceof Error ? error.message : error);
  process.exit(1);
});
