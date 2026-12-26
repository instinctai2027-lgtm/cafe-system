import { describe, expect, it } from 'vitest';
import { worstStatus, type HealthCheck } from '@/server/services/health';
import { configuredChannels, formatAlert } from '@/server/alerts/channels';

const check = (over: Partial<HealthCheck>): HealthCheck => ({
  key: 'database',
  status: 'ok',
  value: 12,
  unit: 'ms',
  detail: 'Database round trip is normal.',
  ...over,
});

describe('health status', () => {
  it('takes the worst check, so one failure is not averaged away', () => {
    expect(worstStatus([check({}), check({ status: 'warn' }), check({})])).toBe('warn');
    expect(worstStatus([check({ status: 'warn' }), check({ status: 'fail' })])).toBe('fail');
    expect(worstStatus([check({}), check({})])).toBe('ok');
    expect(worstStatus([])).toBe('ok');
  });
});

describe('alert message', () => {
  const report = {
    status: 'warn' as const,
    takenAt: '2026-12-26T00:40:00.000Z',
    checks: [
      check({ key: 'database', status: 'warn', value: 640, unit: 'ms', detail: 'Database round trip is slow.' }),
      check({ key: 'stuckOrders', value: 0 }),
    ],
  };

  it('names the measured number and what it means, in Arabic', () => {
    const message = formatAlert(report, 'worse');
    expect(message.text).toContain('640 مللي ثانية');
    expect(message.text).toContain('قاعدة البيانات');
    expect(message.text).toContain('خارج المعدل الطبيعي');
    // Only the check that is actually off appears.
    expect(message.text).not.toContain('أوردرات واقفة');
  });

  it('says plainly that a warn is early warning and a fail is an incident', () => {
    expect(formatAlert(report, 'worse').text).toContain('تنبيه مبكر');
    expect(formatAlert({ ...report, status: 'fail' }, 'worse').text).toContain('تحتاج تدخلاً الآن');
  });

  it('announces recovery rather than going silent', () => {
    const message = formatAlert({ ...report, status: 'ok', checks: [check({})] }, 'recovered');
    expect(message.text).toContain('عاد الوضع إلى طبيعته');
  });
});

describe('channel selection', () => {
  it('has no channel until someone configures one', () => {
    expect(configuredChannels({})).toEqual([]);
  });

  it('takes Telegram from two variables and SMTP from five', () => {
    const telegram = configuredChannels({ TELEGRAM_BOT_TOKEN: 'x', TELEGRAM_CHAT_ID: '1' });
    expect(telegram.map((channel) => channel.name)).toEqual(['telegram']);

    const smtp = configuredChannels({
      ALERT_SMTP_HOST: 'smtp.example.com',
      ALERT_SMTP_PORT: '587',
      ALERT_SMTP_USER: 'alerts@example.com',
      ALERT_SMTP_PASS: 'secret',
      ALERT_EMAIL_TO: 'owner@example.com',
    });
    expect(smtp.map((channel) => channel.name)).toEqual(['smtp']);
  });

  it('does not build a half-configured channel', () => {
    expect(configuredChannels({ TELEGRAM_BOT_TOKEN: 'x' })).toEqual([]);
    expect(configuredChannels({ ALERT_SMTP_HOST: 'h', ALERT_SMTP_USER: 'u' })).toEqual([]);
  });
});
