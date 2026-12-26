import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import {
  alertState,
  auditLogs,
  branches,
  errorEvents,
  healthSamples,
  orders,
  outboxEvents,
  webhookEndpoints,
} from '@/db/schema';
import { countSystemEvents } from '@/server/services/audit';

/**
 * Health checks.
 *
 * These measure things that actually happened, not that a process answered:
 * how long the database took, whether orders are sitting in the kitchen queue
 * too long, whether the outbox is draining, whether the audit chain still links,
 * and how many requests failed recently. Each one reports a number and the
 * threshold it crossed, so an alert can say what is wrong instead of that
 * something is.
 *
 * Thresholds are chosen so that a normal slow morning stays quiet: the warn band
 * is where "this is drifting" lives, and only the fail band is an incident.
 */

export type CheckStatus = 'ok' | 'warn' | 'fail';

export interface HealthCheck {
  /** Stable key the UI and the alert message translate. */
  readonly key: 'database' | 'stuckOrders' | 'outbox' | 'auditChain' | 'errorRate';
  readonly status: CheckStatus;
  /** The measured number, in the unit named below. */
  readonly value: number | null;
  readonly unit: 'ms' | 'count';
  readonly detail: string;
}

export interface HealthReport {
  readonly status: CheckStatus;
  readonly checks: HealthCheck[];
  readonly takenAt: string;
}

const SEVERITY: Record<CheckStatus, number> = { ok: 0, warn: 1, fail: 2 };

export function worstStatus(checks: readonly HealthCheck[]): CheckStatus {
  return checks.reduce<CheckStatus>(
    (worst, check) => (SEVERITY[check.status] > SEVERITY[worst] ? check.status : worst),
    'ok',
  );
}

function band(value: number, warnAt: number, failAt: number): CheckStatus {
  if (value >= failAt) return 'fail';
  if (value >= warnAt) return 'warn';
  return 'ok';
}

/** Median of three round trips, so one slow query does not read as a trend. */
async function measureDatabase(db: Db): Promise<HealthCheck> {
  const samples: number[] = [];
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const started = Date.now();
    await db.execute(sql`select 1`);
    samples.push(Date.now() - started);
  }
  samples.sort((a, b) => a - b);
  const median = samples[1] ?? samples[0] ?? 0;
  const status = band(median, 300, 1_200);
  return {
    key: 'database',
    status,
    value: median,
    unit: 'ms',
    detail:
      status === 'ok'
        ? 'Database round trip is normal.'
        : status === 'warn'
          ? 'Database round trip is slow; queries are taking noticeably longer than usual.'
          : 'Database round trip is very slow; the app will feel broken even though it answers.',
  };
}

/**
 * Orders that reached the kitchen and never moved on.
 *
 * Only orders of a branch that is open count as work waiting for somebody: an
 * order left behind on a branch that has since been closed cannot be served by
 * anyone, and counting it kept the banner amber for days over rows nobody could
 * act on. Those are counted separately and reported as a cleanup note.
 */
async function checkStuckOrders(db: Db): Promise<HealthCheck> {
  const rows = await db
    .select({
      openBranch: sql<number>`count(*) filter (where ${branches.isActive})::int`,
      closedBranch: sql<number>`count(*) filter (where not ${branches.isActive})::int`,
    })
    .from(orders)
    .innerJoin(branches, eq(branches.id, orders.branchId))
    .where(
      and(
        inArray(orders.status, ['SUBMITTED', 'IN_PREP', 'READY']),
        sql`${orders.updatedAt} < now() - interval '4 hours'`,
      ),
    );

  const count = rows[0]?.openBranch ?? 0;
  const onClosedBranches = rows[0]?.closedBranch ?? 0;
  const status = band(count, 1, 5);
  const cleanup =
    onClosedBranches > 0
      ? ` ${onClosedBranches} more order(s) are still open on a branch that is closed; they need cancelling or settling, not serving.`
      : '';

  return {
    key: 'stuckOrders',
    status,
    value: count,
    unit: 'count',
    detail:
      status === 'ok'
        ? `No order at an open branch has been waiting in the kitchen queue for more than four hours.${cleanup}`
        : `${count} order(s) at open branches have not moved for more than four hours; someone has to serve or cancel them.${cleanup}`,
  };
}

/**
 * Outbox events that are due, addressed to somebody, and still not delivered.
 *
 * The outbox is the webhook queue: an event with no subscribed endpoint is
 * complete the moment it is written, so a backlog only means something when
 * there is somewhere for it to go. This build has no consumer at all (there is
 * no way to register an endpoint from the app), so the honest answer here is
 * "nothing to deliver", said out loud, rather than a permanent failure the
 * owner would learn to ignore.
 */
async function checkOutbox(db: Db): Promise<HealthCheck> {
  const endpointRows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(webhookEndpoints)
    .where(eq(webhookEndpoints.isActive, true));
  const endpoints = endpointRows[0]?.count ?? 0;

  if (endpoints === 0) {
    return {
      key: 'outbox',
      status: 'ok',
      value: 0,
      unit: 'count',
      detail: 'No webhook endpoint is configured, so there is nothing to deliver and nothing is waiting.',
    };
  }

  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(outboxEvents)
    .where(
      and(
        eq(outboxEvents.status, 'PENDING'),
        sql`${outboxEvents.nextAttemptAt} < now() - interval '10 minutes'`,
        sql`exists (select 1 from webhook_endpoints w where w.tenant_id = ${outboxEvents.tenantId} and w.is_active = true)`,
      ),
    );
  const count = rows[0]?.count ?? 0;
  const status = band(count, 1, 10);
  return {
    key: 'outbox',
    status,
    value: count,
    unit: 'count',
    detail:
      status === 'ok'
        ? `Every event addressed to the ${endpoints} active endpoint(s) was delivered within ten minutes of becoming due.`
        : `${count} event(s) addressed to ${endpoints} active endpoint(s) have been due for over ten minutes; the outbox is not draining.`,
  };
}

/**
 * The newest link of the audit chain.
 *
 * A full verification is the endpoint and the CLI; this is the cheap tail check
 * that runs every few minutes: the newest entry must chain from the one before
 * it. A rewrite in the middle is caught by the full verifier, a truncated or
 * appended tail here.
 */
async function checkAuditChain(db: Db): Promise<HealthCheck> {
  // The newest entry, then the entry immediately before it *in the same chain*.
  // The chain is per organisation (and one for platform actions), so comparing
  // the newest row against whatever row happens to precede it globally would
  // call a healthy log broken the moment two organisations both write.
  const newestRows = await db
    .select({ tenantId: auditLogs.tenantId, id: auditLogs.id, prevHash: auditLogs.prevHash, entryHash: auditLogs.entryHash, createdAt: auditLogs.createdAt })
    .from(auditLogs)
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(1);
  const newest = newestRows[0];
  if (!newest) {
    return { key: 'auditChain', status: 'ok', value: 0, unit: 'count', detail: 'The audit chain is empty.' };
  }

  const previousRows = await db
    .select({ entryHash: auditLogs.entryHash })
    .from(auditLogs)
    .where(
      newest.tenantId
        ? and(eq(auditLogs.tenantId, newest.tenantId), sql`${auditLogs.createdAt} < ${newest.createdAt}`)
        : and(isNull(auditLogs.tenantId), sql`${auditLogs.createdAt} < ${newest.createdAt}`),
    )
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(1);
  const previous = previousRows[0];

  if (!previous) {
    return {
      key: 'auditChain',
      status: 'ok',
      value: 1,
      unit: 'count',
      detail: 'The newest audit entry starts its chain.',
    };
  }

  const linked = newest.prevHash === previous.entryHash;
  if (!linked) {
    return {
      key: 'auditChain',
      status: 'fail',
      value: 0,
      unit: 'count',
      detail: 'The newest audit entry does not chain from the one before it in its own log; the log may have been rewritten.',
    };
  }

  // A documented system event is not a fault: it is the log saying that a change
  // was made outside the application on purpose.
  const systemEvents = await countSystemEvents(db, newest.tenantId);
  return {
    key: 'auditChain',
    status: 'ok',
    value: 1,
    unit: 'count',
    detail:
      systemEvents > 0
        ? `The newest audit entry chains from the one before it. ${systemEvents} documented change(s) were made outside the application and recorded as system events.`
        : 'The newest audit entry chains from the one before it.',
  };
}

/** Failed requests in the last fifteen minutes, and whether that is a trend. */
async function checkErrorRate(db: Db): Promise<HealthCheck> {
  const rows = await db
    .select({
      recent: sql<number>`count(*) filter (where ${errorEvents.occurredAt} > now() - interval '15 minutes')::int`,
      previous: sql<number>`count(*) filter (where ${errorEvents.occurredAt} <= now() - interval '15 minutes')::int`,
    })
    .from(errorEvents)
    .where(sql`${errorEvents.occurredAt} > now() - interval '30 minutes'`);
  const recent = rows[0]?.recent ?? 0;
  const previous = rows[0]?.previous ?? 0;

  let status = band(recent, 3, 15);
  // A jump against the window before it is the early warning, even below the
  // absolute threshold: three failures after a quiet half hour is a trend.
  if (status === 'ok' && recent >= 3 && recent >= previous * 3) status = 'warn';

  return {
    key: 'errorRate',
    status,
    value: recent,
    unit: 'count',
    detail:
      status === 'ok'
        ? `No unusual failures: ${recent} in the last 15 minutes.`
        : `${recent} failed request(s) in the last 15 minutes against ${previous} in the 15 before that.`,
  };
}

export async function runHealthChecks(db: Db): Promise<HealthReport> {
  const checks: HealthCheck[] = [];
  for (const check of [measureDatabase, checkStuckOrders, checkOutbox, checkAuditChain, checkErrorRate]) {
    try {
      checks.push(await check(db));
    } catch (error) {
      // A check that cannot run is itself a finding, not a reason to say "ok".
      const key = check.name.replace(/^(measure|check)/, '');
      checks.push({
        key: (key.charAt(0).toLowerCase() + key.slice(1)) as HealthCheck['key'],
        status: 'fail',
        value: null,
        unit: 'count',
        detail: `This check could not run: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }
  return { status: worstStatus(checks), checks, takenAt: new Date().toISOString() };
}

export async function recordSample(db: Db, report: HealthReport, source = 'monitor'): Promise<void> {
  await db.insert(healthSamples).values({
    status: report.status,
    checks: report.checks,
    source,
  });
}

export async function latestSample(db: Db) {
  const rows = await db
    .select({ takenAt: healthSamples.takenAt, status: healthSamples.status, checks: healthSamples.checks })
    .from(healthSamples)
    .orderBy(desc(healthSamples.takenAt))
    .limit(1);
  return rows[0] ?? null;
}

export interface AlertDecision {
  /** Send a notification now. */
  readonly notify: boolean;
  /** The app has only just started: record the sample, stay quiet, judge next time. */
  readonly warmingUp: boolean;
  readonly reason: 'recovered' | 'worse' | 'still-failing' | 'unchanged' | 'warming-up';
}

/**
 * Whether this run is worth an alert.
 *
 * Two rules keep it quiet. An alert is sent when the state gets worse, when it
 * recovers, or as a six-hourly reminder while it stays bad - never on every
 * poll. And a run is treated as a warm-up when nothing has been measured for a
 * while, which is exactly the first minutes after a cold start: the sample is
 * recorded and the next run, five minutes later, judges with a warm app.
 */
export async function decideAlert(
  db: Db,
  report: HealthReport,
  now = new Date(),
): Promise<AlertDecision> {
  const rows = await db.select().from(alertState).where(eq(alertState.id, 'health')).limit(1);
  const previous = rows[0] ?? null;
  const latest = await latestSample(db);

  const idleMs = latest ? now.getTime() - new Date(latest.takenAt).getTime() : Number.POSITIVE_INFINITY;
  if (idleMs > 30 * 60 * 1000) {
    return { notify: false, warmingUp: true, reason: 'warming-up' };
  }

  const previousStatus: CheckStatus = (previous?.status as CheckStatus | undefined) ?? 'ok';
  const worse = SEVERITY[report.status] > SEVERITY[previousStatus];
  const recovered = SEVERITY[report.status] < SEVERITY[previousStatus];
  // Reminders are six-hourly, and a problem that has never been announced is
  // announced now rather than being treated as overdue.
  const lastSentAt = previous?.lastSentAt ? new Date(previous.lastSentAt).getTime() : now.getTime();
  const overdue = report.status !== 'ok' && now.getTime() - lastSentAt > 6 * 60 * 60 * 1000;

  if (worse) return { notify: true, warmingUp: false, reason: 'worse' };
  if (recovered) return { notify: true, warmingUp: false, reason: 'recovered' };
  if (overdue) return { notify: true, warmingUp: false, reason: 'still-failing' };
  return { notify: false, warmingUp: false, reason: 'unchanged' };
}

export async function rememberAlert(db: Db, report: HealthReport, sent: boolean, now = new Date()): Promise<void> {
  const fingerprint = report.checks
    .filter((check) => check.status !== 'ok')
    .map((check) => `${check.key}:${check.status}`)
    .sort()
    .join('|');
  const values = {
    status: report.status,
    fingerprint: fingerprint || null,
    lastSentAt: sent ? now : undefined,
    updatedAt: now,
  };
  await db
    .insert(alertState)
    .values({ id: 'health', status: values.status, fingerprint: values.fingerprint, lastSentAt: sent ? now : null, updatedAt: now })
    .onConflictDoUpdate({
      target: alertState.id,
      set: sent
        ? { status: values.status, fingerprint: values.fingerprint, lastSentAt: now, updatedAt: now }
        : { status: values.status, fingerprint: values.fingerprint, updatedAt: now },
    });
}

/** Records an API failure so the error-rate check has something real to count. */
export async function recordErrorEvent(
  db: Db,
  params: { path: string; status: number; code?: string | null; tenantId?: string | null },
): Promise<void> {
  try {
    await db.insert(errorEvents).values({
      path: params.path.slice(0, 200),
      status: params.status,
      code: params.code ?? null,
      tenantId: params.tenantId ?? null,
    });
  } catch {
    // Recording the failure must never be the reason a request fails.
  }
}
