import { timingSafeEqualString } from '@/lib/ids';
import { requireEnv } from '@/lib/load-env';
import { getDb } from '@/db';
import { dispatchOutbox } from '@/server/services/webhook-dispatch';
import { jsonOk, route } from '@/server/http/api';
import { errors } from '@/server/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Drains due webhook deliveries.
 *
 * Call it from a scheduler (Vercel Cron, or any external pinger) with the
 * shared secret. Nothing depends on this running for an order to be valid: the
 * outbox row is committed with the order, and delivery is retried until the
 * attempt budget is spent.
 */
export const POST = route(async (request: Request) => {
  const secret = request.headers.get('x-internal-secret') ?? '';
  if (!timingSafeEqualString(secret, requireEnv('INTERNAL_JOB_SECRET'))) {
    throw errors.forbidden('Invalid internal job secret.');
  }
  // A boot after a long outage has a backlog: the caller may ask for a bigger
  // batch than the steady-state default of 25.
  const requested = Number.parseInt(new URL(request.url).searchParams.get('limit') ?? '', 10);
  const limit = Number.isFinite(requested) ? Math.min(Math.max(requested, 1), 200) : undefined;
  const report = await dispatchOutbox(getDb(), { limit });
  return jsonOk(report);
});
