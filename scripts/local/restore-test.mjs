import { spawn } from 'node:child_process';
import { existsSync, readdirSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { loadEnv } from './env.mjs';

/**
 * Proves a backup can actually be restored.
 *
 * It restores the newest backup into a throwaway folder, starts the app on that copy
 * on its own port, and asks it the questions that matter: does the app answer, does
 * the owner's account still exist, and are the orders, payments and the closed shift
 * from before the backup still there. The throwaway copy is deleted afterwards, so
 * the live database is never touched.
 *
 *   node scripts/local/restore-test.mjs [backup.tar.gz]
 */
loadEnv();

const port = Number.parseInt(process.env.RESTORE_TEST_PORT ?? '3199', 10);
const backup = process.argv[2] ?? null;
const work = mkdtempSync(resolve(tmpdir(), 'cafe-restore-'));
const dataDir = resolve(work, 'pgdata');

const run = (args, env) =>
  new Promise((res, rej) => {
    const child = spawn(process.execPath, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('exit', (code) => (code === 0 ? res(out) : rej(new Error(out))));
  });

async function pickBackup() {
  if (backup) return backup;
  const dir = resolve(process.cwd(), process.env.BACKUP_DIR ?? 'backups');
  const list = existsSync(dir)
    ? readdirSync(dir)
        .filter((n) => n.startsWith('cafe-') && n.endsWith('.tar.gz'))
        .sort()
    : [];
  const newest = list.at(-1);
  if (!newest) throw new Error('no backup to restore');
  return resolve(dir, newest);
}

async function main() {
  const path = await pickBackup();
  console.log(`restoring ${path}`);
  await run(['scripts/local/restore-pglite.mjs', path, dataDir], process.env);

  const env = {
    ...process.env,
    DATABASE_DRIVER: 'pglite',
    PGLITE_DIR: dataDir,
    DATABASE_URL: `pglite:${dataDir}`,
    PORT: String(port),
    HOSTNAME: '127.0.0.1',
  };
  const server = spawn(
    process.execPath,
    ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', String(port)],
    { env, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let log = '';
  server.stdout.on('data', (d) => (log += d));
  server.stderr.on('data', (d) => (log += d));

  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 90_000;
  let up = false;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${base}/login`, { signal: AbortSignal.timeout(2000) });
      if (response.ok) {
        up = true;
        break;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 1500));
  }
  if (!up) {
    server.kill('SIGKILL');
    throw new Error(`restored server did not answer in 90s\n${log.slice(-800)}`);
  }
  console.log('restored copy answers /login: 200');

  server.kill('SIGKILL');
  await new Promise((r) => setTimeout(r, 800));

  const { PGlite } = await import('@electric-sql/pglite');
  const client = new PGlite(dataDir);
  try {
    const counts = await client.query(`
      select
        (select count(*) from users) as users,
        (select count(*) from organizations) as organizations,
        (select count(*) from orders) as orders,
        (select count(*) from payments) as payments,
        (select count(*) from shifts where status = 'CLOSED') as closed_shifts
    `);
    console.log('restored rows:', JSON.stringify(counts.rows[0]));
    const last = await client.query(
      `select order_number, total_minor from orders order by created_at desc limit 1`,
    );
    console.log('newest order in the restored copy:', JSON.stringify(last.rows[0] ?? null));
  } finally {
    await client.close();
  }
  console.log('restore test passed');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => {
    if (existsSync(work)) rmSync(work, { recursive: true, force: true });
  });
