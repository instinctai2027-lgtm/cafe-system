import { getDb } from '@/db';
import { jsonOk, route } from '@/server/http/api';
import { AppError } from '@/server/errors';
import { decideAlert, recordSample, rememberAlert, runHealthChecks } from '@/server/services/health';
import { configuredChannels, formatAlert } from '@/server/alerts/channels';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The health report a free external monitor polls.
 *
 * It measures, records, and only then decides whether to notify. It answers 200
 * with the numbers even when they are bad: the monitor's own "this URL stopped
 * answering" alarm covers the case where the app cannot answer at all, which is
 * the one case this endpoint can never report on itself.
 *
 * Protected by HEALTH_TOKEN, because it writes a sample on every call and can
 * send a message. Without the variable set it answers 503 and does nothing.
 */
async function handle(request: Request): Promise<Response> {
  const expected = process.env.HEALTH_TOKEN?.trim();
  if (!expected) {
    throw new AppError('INTERNAL', 'Health reporting is not configured: set HEALTH_TOKEN.');
  }
  const url = new URL(request.url);
  const provided = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim() || url.searchParams.get('token')?.trim();
  if (!provided || provided !== expected) {
    throw new AppError('UNAUTHENTICATED', 'A valid health token is required.');
  }

  const db = getDb();
  const report = await runHealthChecks(db);
  const decision = await decideAlert(db, report);
  await recordSample(db, report, decision.warmingUp ? 'warm-up' : 'monitor');

  let delivered: string[] = [];
  if (decision.notify && !decision.warmingUp) {
    const channels = configuredChannels();
    const message = formatAlert(report, decision.reason === 'still-failing' ? 'still-failing' : decision.reason === 'recovered' ? 'recovered' : 'worse');
    for (const channel of channels) {
      try {
        await channel.send(message);
        delivered = [...delivered, channel.name];
      } catch (error) {
        delivered = [...delivered, `${channel.name}:failed:${error instanceof Error ? error.message : 'unknown'}`];
      }
    }
  }
  // The decision time is what is remembered, not the delivery result: a channel
  // that is misconfigured must not turn into an alert every five minutes. A
  // warm-up run records nothing here, so the next poll still sees the change and
  // announces it instead of treating it as already announced.
  if (!decision.warmingUp) {
    await rememberAlert(db, report, decision.notify);
  }

  return jsonOk({
    status: report.status,
    checks: report.checks,
    takenAt: report.takenAt,
    alert: { sent: delivered, reason: decision.reason, warmingUp: decision.warmingUp },
    channels: configuredChannels().map((channel) => channel.name),
  });
}

export const GET = route(handle);
export const POST = route(handle);
