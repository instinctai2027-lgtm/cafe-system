import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Loads `.env.local` then `.env` for the local server scripts.
 *
 * Next.js loads these files itself for the web app, but the scripts run outside
 * Next, so they parse the same files the same way: `KEY=value`, `#` comments,
 * quoted values stripped, and a value already in `process.env` always wins.
 */
export function loadEnv(root = process.cwd(), files = ['.env.local', '.env']) {
  for (const file of files) {
    const path = resolve(root, file);
    if (!existsSync(path)) continue;
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      if (process.env[key] !== undefined) continue;
      let value = trimmed.slice(eq + 1).trim();
      if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) {
        value = value.slice(1, -1);
      }
      process.env[key] = value;
    }
  }
}

export function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`\n[error] ${name} is not set. Put it in .env.local next to package.json.\n`);
    process.exit(1);
  }
  return value;
}

/** Never print a password from a connection string. */
export function redact(url) {
  return url.replace(/\/\/[^@/]*@/, '//***@');
}
