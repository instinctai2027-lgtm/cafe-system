import { requirePagePermission } from '@/server/auth/page';
import { getDb } from '@/db';
import { getLocale } from '@/lib/i18n/server';
import { loadMessagingSettings, toSettingsView } from '@/server/messaging/channel';
import { MessagingSettings } from './messaging-settings';

export const dynamic = 'force-dynamic';

export default async function MessagingPage() {
  const actor = await requirePagePermission('admin:manage');
  const db = getDb();
  const locale = await getLocale();
  const row = actor.tenantId ? await loadMessagingSettings(db, actor.tenantId) : null;

  return <MessagingSettings locale={locale} settings={toSettingsView(row)} />;
}
