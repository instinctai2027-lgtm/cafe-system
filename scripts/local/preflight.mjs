import { execFileSync } from 'node:child_process';
import { existsSync, statfsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnv, redact } from './env.mjs';

/**
 * Checks everything the local server needs before it starts.
 *
 * Every line is a real check, not advice: the script exits non-zero when a
 * required item fails, so "it looks fine" is never the answer.
 */
loadEnv();

const root = process.cwd();
const checks = [];
const check = (name, ok, detail) => checks.push({ name, ok, detail });

const nodeMajor = Number.parseInt(process.versions.node.split('.')[0], 10);
check('Node.js 20 or newer', nodeMajor >= 20, `running ${process.versions.node}`);

const envFile = existsSync(resolve(root, '.env.local')) ? '.env.local' : existsSync(resolve(root, '.env')) ? '.env' : null;
check('env file', Boolean(envFile), envFile ? `using ${envFile}` : 'no .env.local or .env found');

const dbUrl = process.env.DATABASE_URL ?? '';
check('DATABASE_URL', dbUrl.length > 0, dbUrl ? redact(dbUrl) : 'missing');

const secret = process.env.SESSION_SECRET ?? '';
check('SESSION_SECRET', secret.length >= 32 && !/replace-me/i.test(secret), secret ? `${secret.length} characters` : 'missing');

const internal = process.env.INTERNAL_JOB_SECRET ?? '';
check('INTERNAL_JOB_SECRET', internal.length >= 32 && !/replace-me/i.test(internal), internal ? `${internal.length} characters` : 'missing');

check('build output', existsSync(resolve(root, '.next/BUILD_ID')), existsSync(resolve(root, '.next/BUILD_ID')) ? '.next/BUILD_ID present' : 'run npm run build first');
check('migrations folder', existsSync(resolve(root, 'drizzle/meta/_journal.json')), 'drizzle/meta/_journal.json');

let pgDump = '';
try {
  pgDump = execFileSync(process.env.PG_DUMP ?? 'pg_dump', ['--version'], { encoding: 'utf8' }).trim();
} catch {
  pgDump = '';
}
check('pg_dump on PATH', pgDump.length > 0, pgDump || 'add PostgreSQL bin to PATH for backups');

try {
  const stats = statfsSync(root);
  const freeGb = (stats.bavail * stats.bsize) / 1024 ** 3;
  check('free disk space', freeGb >= 2, `${freeGb.toFixed(1)} GB free`);
} catch {
  check('free disk space', true, 'not measurable on this platform');
}

for (const c of checks) {
  console.log(`${c.ok ? '[ok]  ' : '[FAIL]'} ${c.name}${c.detail ? ` - ${c.detail}` : ''}`);
}

const failed = checks.filter((c) => !c.ok);
if (failed.length > 0) {
  console.error(`\n${failed.length} check(s) failed.`);
  process.exit(1);
}
console.log('\nAll checks passed.');
