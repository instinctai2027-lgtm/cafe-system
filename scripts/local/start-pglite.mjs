import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { loadEnv } from './env.mjs';
import { ensureDatabase } from './ensure-db.mjs';

/**
 * Starts the cafe's server with its own embedded database.
 *
 * One process serves the till, the kitchen, the display and the customer screen
 * on the shop's network. Nothing here reaches the internet: the database is a
 * directory on this machine, and the only network traffic is the staff's own
 * devices talking to this port.
 */
loadEnv();

const dataDir = resolve(process.cwd(), process.env.PGLITE_DIR ?? 'data/pgdata');
// No database file ships with the app: the first start creates it and applies
// every migration, and later starts only catch up on what is missing.
const migrated = await ensureDatabase(dataDir);
console.log(
  migrated.applied > 0
    ? `database ready at ${dataDir} (${migrated.applied} migrations applied)`
    : `database ready at ${dataDir} (up to date)`,
);

const port = process.env.PORT ?? '3000';
const env = {
  ...process.env,
  PGLITE_DIR: dataDir,
  DATABASE_DRIVER: 'pglite',
  // The URL is unused by the embedded driver but the app requires one to exist.
  DATABASE_URL: process.env.DATABASE_URL ?? `pglite:${dataDir}`,
  NODE_ENV: 'production',
};

console.log(`Serving on http://0.0.0.0:${port} with the database at ${dataDir}`);
const child = spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', port, '-H', '0.0.0.0'], {
  stdio: 'inherit',
  env,
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}
child.on('exit', (code) => process.exit(code ?? 0));
