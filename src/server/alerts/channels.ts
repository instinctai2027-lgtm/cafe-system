import { translate } from '@/lib/i18n/dictionary';
import type { HealthCheck, HealthReport } from '@/server/services/health';

/**
 * Alert delivery.
 *
 * The message is built here, not by the channel: one Arabic-first text that
 * names the measured number and what it means, so Telegram today and email
 * later say exactly the same thing. Channels are chosen from the environment
 * and nothing is hardcoded - a deployment with no variables simply has no
 * channel and the monitor records the sample without sending.
 */

export interface AlertMessage {
  readonly subject: string;
  readonly text: string;
}

export interface AlertChannel {
  readonly name: 'telegram' | 'smtp';
  send(message: AlertMessage): Promise<void>;
}

const CHECK_VALUE_KEY: Record<HealthCheck['key'], 'health.value.database' | 'health.value.stuckOrders' | 'health.value.outbox' | 'health.value.auditChain' | 'health.value.errorRate'> = {
  database: 'health.value.database',
  stuckOrders: 'health.value.stuckOrders',
  outbox: 'health.value.outbox',
  auditChain: 'health.value.auditChain',
  errorRate: 'health.value.errorRate',
};

const CHECK_LABEL_AR: Record<HealthCheck['key'], string> = {
  database: 'قاعدة البيانات',
  stuckOrders: 'أوردرات واقفة',
  outbox: 'طابور الإرسال',
  auditChain: 'سلسلة التدقيق',
  errorRate: 'أخطاء الطلبات',
};

/**
 * One Arabic line per failing check: what it is, the number it measured, and
 * whether that is a warning or something to act on now. The English detail the
 * check carries stays in the API response for whoever reads the logs.
 */
function describeCheck(check: HealthCheck): string {
  const value = translate('ar', CHECK_VALUE_KEY[check.key], { value: String(check.value ?? '—') });
  const note = translate('ar', check.status === 'fail' ? 'health.note.fail' : 'health.note.warn');
  return `• ${CHECK_LABEL_AR[check.key]}: ${value} — ${note}`;
}

/** One message, Arabic first, with the numbers that made it fire. */
export function formatAlert(report: HealthReport, reason: 'worse' | 'recovered' | 'still-failing'): AlertMessage {
  const failing = report.checks.filter((check) => check.status !== 'ok');
  if (reason === 'recovered') {
    return {
      subject: 'Cafe System: عاد الوضع إلى طبيعته',
      text: `Cafe System — عاد الوضع إلى طبيعته.\nاجتازت جميع الفحوصات في ${report.takenAt}.`,
    };
  }
  const headline =
    report.status === 'fail' ? 'توجد مشكلة تحتاج تدخلاً الآن' : 'قياس واحد خارج المعدل الطبيعي، والنظام ما زال يعمل';
  return {
    subject: `Cafe System: ${report.status === 'fail' ? 'مشكلة' : 'تنبيه'}`,
    text: [
      `Cafe System — ${headline}.`,
      `وقت القياس: ${report.takenAt}`,
      '',
      ...failing.map(describeCheck),
      '',
      report.status === 'fail'
        ? 'هذه الأرقام ناتجة عن قياس فعلي على النظام، وليست مجرد استجابة الخادم.'
        : 'هذا تنبيه مبكر: تجاوزت الأرقام الحد الآمن والنظام ما زال يعمل. وإذا زادت الأرقام تحوّل التنبيه إلى عطل.',
    ].join('\n'),
  };
}

type Env = Record<string, string | undefined>;

export function telegramChannel(env: Env = process.env): AlertChannel | null {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) return null;
  return {
    name: 'telegram',
    async send(message) {
      const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: `${message.subject}\n\n${message.text}` }),
      });
      if (!response.ok) {
        throw new Error(`Telegram refused the alert: ${response.status} ${await response.text()}`);
      }
    },
  };
}

/**
 * SMTP, for when he creates an app password.
 *
 * Sent by hand over a socket rather than with a mail library: the message is a
 * plain-text alert to one recipient, and this keeps the dependency list at the
 * same size. It speaks EHLO, AUTH LOGIN, MAIL FROM, RCPT TO, DATA over TLS
 * (port 465) or STARTTLS (587).
 */
export function smtpChannel(env: Env = process.env): AlertChannel | null {
  const host = env.ALERT_SMTP_HOST?.trim();
  const port = Number(env.ALERT_SMTP_PORT ?? '587');
  const user = env.ALERT_SMTP_USER?.trim();
  const pass = env.ALERT_SMTP_PASS;
  const to = env.ALERT_EMAIL_TO?.trim();
  if (!host || !user || !pass || !to) return null;
  return {
    name: 'smtp',
    async send(message) {
      const { sendMail } = await import('./smtp');
      await sendMail({ host, port, user, pass, to, subject: message.subject, text: message.text });
    },
  };
}

export function configuredChannels(env: Env = process.env): AlertChannel[] {
  return [telegramChannel(env), smtpChannel(env)].filter((channel): channel is AlertChannel => channel !== null);
}
