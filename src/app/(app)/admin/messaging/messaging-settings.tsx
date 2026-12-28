'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { translate } from '@/lib/i18n/dictionary';
import type { Locale } from '@/lib/i18n/dictionary';
import { messageForCode } from '@/lib/ui/error-message';
import type { MessagingSettingsView } from '@/server/messaging/channel';

/**
 * The WhatsApp bridge settings.
 *
 * His Evolution runs on his own PC behind a free tunnel whose address changes
 * every restart, so the address, the instance and the key are edited here and not
 * in a deploy. The key is write-only: the screen can say whether one is stored,
 * never show it. The test button sends one real message to a number on the test
 * list, so the bridge can be proven without a customer waiting for a password.
 */
/**
 * The provider's reason, said in words.
 *
 * A raw code like `evolution_timeout` tells a cafe manager nothing; the sentence
 * tells them to check that the computer is on.
 */
const REASON_KEYS: Record<string, Parameters<typeof translate>[1]> = {
  whatsapp_not_configured: 'messaging.reason.notConfigured',
  whatsapp_incomplete: 'messaging.reason.incomplete',
  whatsapp_key_unreadable: 'messaging.reason.keyUnreadable',
  dry_run: 'messaging.reason.dryRun',
  evolution_timeout: 'messaging.reason.timeout',
  evolution_unreachable: 'messaging.reason.unreachable',
  evolution_http: 'messaging.reason.http',
};

function reasonText(reason: string, t: (key: Parameters<typeof translate>[1]) => string): string {
  const key = REASON_KEYS[reason] ?? REASON_KEYS[reason.split(':')[0]] ?? REASON_KEYS[reason.split('_')[0]];
  return key ? t(key) : t('messaging.reason.unknown');
}

export function MessagingSettings({ locale, settings }: { locale: Locale; settings: MessagingSettingsView }) {
  const t = (key: Parameters<typeof translate>[1], params?: Record<string, string | number>) =>
    translate(locale, key, params);
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [form, setForm] = useState({
    whatsappEnabled: settings.whatsappEnabled,
    dryRun: settings.dryRun,
    evolutionBaseUrl: settings.evolutionBaseUrl ?? '',
    evolutionInstance: settings.evolutionInstance ?? '',
    evolutionApiKey: '',
    testRecipients: settings.testRecipients.join(', '),
  });
  const [message, setMessage] = useState<string | null>(null);
  const [testTo, setTestTo] = useState('');
  const [testResult, setTestResult] = useState<string | null>(null);

  async function send(url: string, method: string, body: unknown): Promise<{ error: string | null; data?: unknown }> {
    const response = await fetch(url, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (response.ok) return { error: null, data: (await response.json().catch(() => null))?.data };
    const payload = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
    return { error: messageForCode(payload?.error?.code, t, 'error.unknown') };
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">{t('messaging.title')}</h1>
        <p className="text-sm text-neutral-500">{t('messaging.subtitle')}</p>
      </div>

      {message ? <p className="rounded-lg bg-neutral-100 px-3 py-2 text-sm">{message}</p> : null}

      <section className="flex flex-col gap-3 rounded-xl border border-neutral-200 bg-white p-4">
        <h2 className="text-sm font-semibold">{t('messaging.whatsapp')}</h2>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.whatsappEnabled}
            onChange={(event) => setForm({ ...form, whatsappEnabled: event.target.checked })}
          />
          {t('messaging.enabled')}
        </label>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.dryRun}
            onChange={(event) => setForm({ ...form, dryRun: event.target.checked })}
          />
          {t('messaging.dryRun')}
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="text-neutral-500">{t('messaging.baseUrl')}</span>
          <input
            value={form.evolutionBaseUrl}
            onChange={(event) => setForm({ ...form, evolutionBaseUrl: event.target.value })}
            placeholder="https://xxxx.ngrok-free.app"
            dir="ltr"
            className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="text-neutral-500">{t('messaging.instance')}</span>
          <input
            value={form.evolutionInstance}
            onChange={(event) => setForm({ ...form, evolutionInstance: event.target.value })}
            dir="ltr"
            className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="text-neutral-500">
            {settings.evolutionApiKeySet ? t('messaging.apiKeySet') : t('messaging.apiKey')}
            {settings.evolutionApiKeySet && !settings.evolutionApiKeyProtected ? (
              <span className="ms-1 text-amber-700">{t('messaging.apiKeyPlain')}</span>
            ) : null}
          </span>
          <input
            value={form.evolutionApiKey}
            onChange={(event) => setForm({ ...form, evolutionApiKey: event.target.value })}
            placeholder={settings.evolutionApiKeySet ? '••••••••' : ''}
            dir="ltr"
            autoComplete="off"
            className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
          />
        </label>

        <label className="flex flex-col gap-1 text-xs">
          <span className="text-neutral-500">{t('messaging.testRecipients')}</span>
          <input
            value={form.testRecipients}
            onChange={(event) => setForm({ ...form, testRecipients: event.target.value })}
            placeholder="0101 234 5678, 0111 222 3344"
            dir="ltr"
            className="rounded-lg border border-neutral-300 px-3 py-2 text-sm"
          />
        </label>

        <button
          type="button"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const result = await send('/api/admin/messaging', 'PATCH', {
                whatsappEnabled: form.whatsappEnabled,
                dryRun: form.dryRun,
                evolutionBaseUrl: form.evolutionBaseUrl || null,
                evolutionInstance: form.evolutionInstance || null,
                ...(form.evolutionApiKey ? { evolutionApiKey: form.evolutionApiKey } : {}),
                testRecipients: form.testRecipients
                  .split(',')
                  .map((entry) => entry.trim())
                  .filter(Boolean),
              });
              setMessage(result.error ?? t('messaging.saved'));
              setForm((current) => ({ ...current, evolutionApiKey: '' }));
              if (!result.error) router.refresh();
            })
          }
          className="self-start rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {t('common.save')}
        </button>
      </section>

      <section className="flex flex-col gap-2 rounded-xl border border-neutral-200 bg-white p-4">
        <h2 className="text-sm font-semibold">{t('messaging.test')}</h2>
        <p className="text-xs text-neutral-500">{t('messaging.testHint')}</p>
        <div className="flex flex-wrap items-end gap-2">
          <input
            value={testTo}
            onChange={(event) => setTestTo(event.target.value)}
            placeholder="0101 234 5678"
            dir="ltr"
            className="w-40 rounded-lg border border-neutral-300 px-3 py-2 text-sm"
          />
          <button
            type="button"
            disabled={pending || testTo.trim().length < 6}
            onClick={() =>
              startTransition(async () => {
                const result = await send('/api/admin/messaging', 'POST', { to: testTo.trim() });
                const payload = result.data as { result?: { outcome: string; reason?: string } } | undefined;
                const outcome = payload?.result;
                setTestResult(
                  result.error ??
                    (outcome?.outcome === 'SENT'
                      ? t('messaging.testSent')
                      : t('messaging.testSkipped', {
                          reason: reasonText(outcome?.reason ?? 'unknown', t),
                        })),
                );
              })
            }
            className="rounded-lg border border-neutral-300 px-3 py-2 text-sm font-medium disabled:opacity-50"
          >
            {t('messaging.sendTest')}
          </button>
        </div>
        {testResult ? <p className="text-xs text-neutral-700">{testResult}</p> : null}
      </section>

      <section className="flex flex-col gap-1 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
        <p className="font-semibold">{t('messaging.smsTitle')}</p>
        <p>{t('messaging.smsBody')}</p>
      </section>
    </div>
  );
}
