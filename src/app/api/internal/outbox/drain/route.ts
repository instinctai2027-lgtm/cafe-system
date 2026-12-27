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
  const report = await dispatchOutbox(getDb());
  return jsonOk(report);
});
