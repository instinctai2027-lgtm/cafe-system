import { getDb } from '@/db';
import { latestSample, recordSample, runHealthChecks } from '@/server/services/health';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import type { HealthCheck } from '@/server/services/health';

/**
 * The in-app alert banner.
 *
 * Server-rendered, and only mounted for roles that can do something about it
 * (`admin:manage`), so a waiter or cashier never sees a system banner they
 * cannot act on. It reads the last recorded sample; when that is stale it runs
 * the checks itself, because an admin looking at the screen is exactly the
 * moment a fresh answer is worth the queries.
 */

const STALE_MS = 15 * 60 * 1000;

const CHECK_KEY_AR: Record<HealthCheck['key'], 'health.check.database' | 'health.check.stuckOrders' | 'health.check.outbox' | 'health.check.auditChain' | 'health.check.errorRate'> = {
  database: 'health.check.database',
  stuckOrders: 'health.check.stuckOrders',
  outbox: 'health.check.outbox',
  auditChain: 'health.check.auditChain',
  errorRate: 'health.check.errorRate',
};


const CHECK_VALUE_KEY: Record<HealthCheck['key'], 'health.value.database' | 'health.value.stuckOrders' | 'health.value.outbox' | 'health.value.auditChain' | 'health.value.errorRate'> = {
  database: 'health.value.database',
  stuckOrders: 'health.value.stuckOrders',
  outbox: 'health.value.outbox',
  auditChain: 'health.value.auditChain',
  errorRate: 'health.value.errorRate',
};

export async function HealthBanner() {
  const db = getDb();
  const locale = await getLocale();

  let sample = await latestSample(db);
  if (!sample || Date.now() - new Date(sample.takenAt).getTime() > STALE_MS) {
    const report = await runHealthChecks(db);
    await recordSample(db, report, 'in-app');
    sample = { takenAt: new Date(report.takenAt), status: report.status, checks: report.checks };
  }

  if (sample.status === 'ok') return null;
  const checks = (sample.checks as HealthCheck[]).filter((check) => check.status !== 'ok');
  const failing = sample.status === 'fail';

  return (
    <div
      className={`mx-auto mb-4 w-full max-w-6xl rounded-xl px-4 py-3 text-sm ${
        failing ? 'bg-red-50 text-red-900 ring-1 ring-red-200' : 'bg-amber-50 text-amber-900 ring-1 ring-amber-200'
      }`}
    >
      <p className="font-semibold">
        {translate(locale, failing ? 'health.bannerFail' : 'health.bannerWarn')}
      </p>
      {/*
       * One complete sentence per check. The pieces used to be laid out as separate
       * flex items with no punctuation, so at a narrow width they ran together into
       * a line nobody could read ("أوردرات واقفة 4 أوردر بزره المعدل الطبيعي...").
       */}
      <ul className="mt-1.5 flex flex-col gap-1">
        {checks.map((check) => (
          <li key={check.key} className="tabular-nums">
            {translate(locale, 'health.bannerLine', {
              check: translate(locale, CHECK_KEY_AR[check.key]),
              value: translate(locale, CHECK_VALUE_KEY[check.key], { value: String(check.value ?? '—') }),
              note: translate(locale, check.status === 'fail' ? 'health.note.fail' : 'health.note.warn'),
            })}
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-xs opacity-70">
        {translate(locale, 'health.bannerWhen', {
          time: new Date(sample.takenAt).toLocaleTimeString(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', {
            hour: '2-digit',
            minute: '2-digit',
          }),
        })}
      </p>
    </div>
  );
}
