import { sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { jsonOk, route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Liveness plus a real database round-trip, so a broken connection is visible. */
export const GET = route(async () => {
  const startedAt = Date.now();
  const result = (await getDb().execute(sql`select 1 as ok`)) as unknown as {
    rows: { ok: number }[];
  };
  return jsonOk({
    status: result.rows[0]?.ok === 1 ? 'ok' : 'degraded',
    database: 'reachable',
    latencyMs: Date.now() - startedAt,
    time: new Date().toISOString(),
  });
});
