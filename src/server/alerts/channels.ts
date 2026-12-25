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

const CHECK_LABEL_AR: Record<HealthCheck['key'], string> = {
  database: 'قاعدة البيانات',
  stuckOrders: 'أوردرات واقفة',
  outbox: 'طابور الإرسال',
  auditChain: 'سلسلة التدقيق',
  errorRate: 'أخطاء الطلبات',
};

function describeCheck(check: HealthCheck): string {
  const value = check.unit === 'ms' ? `${check.value} مللي ثانية` : `${check.value}`;
  return `• ${CHECK_LABEL_AR[check.key]}: ${value} — ${check.detail}`;
}

/** One message, Arabic first, with the numbers that made it fire. */
export function formatAlert(report: HealthReport, reason: 'worse' | 'recovered' | 'still-failing'): AlertMessage {
  const failing = report.checks.filter((check) => check.status !== 'ok');
  if (reason === 'recovered') {
    return {
      subject: 'Cafe System: الوضع رجع طبيعي',
      text: `Cafe System — الوضع رجع طبيعي.\nكل الفحوصات عدّت في ${report.takenAt}.`,
    };
  }
  const headline =
    report.status === 'fail' ? 'فيه مشكلة محتاجة تدخل دلوقتي' : 'فيه حاجة بتتعبّ، لسه مش عطل';
  return {
    subject: `Cafe System: ${report.status === 'fail' ? 'مشكلة' : 'تحذير'}`,
    text: [
      `Cafe System — ${headline}.`,
      `الوقت: ${report.takenAt}`,
      '',
      ...failing.map(describeCheck),
      '',
      report.status === 'fail'
        ? 'الأرقام دي جاية من قياس حقيقي على النظام، مش من إن السيرفر رد.'
        : 'ده تحذير مبكر: الأرقام اتعدّت الحد الآمن بس النظام لسه شغال. لو الأرقام زادت هيتحول لعطل.',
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
