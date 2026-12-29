import { requirePagePermission } from '@/server/auth/page';
import { getDb } from '@/db';
import { getLocale } from '@/lib/i18n/server';
import { loadMessagingSettings, toSettingsView } from '@/server/messaging/channel';
import { listCampaigns } from '@/server/services/campaigns';
import { formatEgyptianPhone } from '@/server/services/customers';
import { customers as customersTable } from '@/db/schema';
import { asc, eq } from 'drizzle-orm';
import { CampaignsPanel } from './campaigns-panel';
import { MessagingSettings } from './messaging-settings';

export const dynamic = 'force-dynamic';

export default async function MessagingPage() {
  const actor = await requirePagePermission('admin:manage');
  const db = getDb();
  const locale = await getLocale();
  const row = actor.tenantId ? await loadMessagingSettings(db, actor.tenantId) : null;
  const campaigns = actor.tenantId ? await listCampaigns(db, { actor }) : [];
  const audience = actor.tenantId
    ? await db
        .select({ id: customersTable.id, name: customersTable.name, phone: customersTable.phone })
        .from(customersTable)
        .where(eq(customersTable.tenantId, actor.tenantId))
        .orderBy(asc(customersTable.name))
        .limit(200)
    : [];

  return (
    <div className="flex flex-col gap-4">
      <MessagingSettings locale={locale} settings={toSettingsView(row)} />
      <CampaignsPanel
        locale={locale}
        campaigns={campaigns}
        customers={audience.map((customer) => ({
          id: customer.id,
          name: customer.name,
          phoneDisplay: customer.phone ? formatEgyptianPhone(customer.phone) : null,
        }))}
      />
    </div>
  );
}
