import Link from 'next/link';
import { requirePagePermission } from '@/server/auth/page';
import { getDb } from '@/db';
import { listAuditLog } from '@/server/services/audit-read';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { ChainStatus } from './chain-status';

export const dynamic = 'force-dynamic';

export default async function AuditPage() {
  const actor = await requirePagePermission('audit:read');
  const db = getDb();
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const entries = await listAuditLog(db, { actor, limit: 50 });

  return (
    <div className="flex flex-col gap-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('audit.title')}</h1>
          <p className="text-sm text-neutral-500">{t('audit.subtitle')}</p>
        </div>
        <Link href="/admin" className="rounded-md border border-neutral-300 px-2.5 py-1.5 text-xs font-medium">
          {t('admin.title')}
        </Link>
      </header>

      <ChainStatus locale={locale} />

      <section className="rounded-xl border border-neutral-200 bg-white">
        <ul className="divide-y divide-neutral-100">
          {entries.map((entry) => (
            <li key={entry.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
              <span className="min-w-40 flex-1 font-medium">{entry.action}</span>
              <span className="text-xs text-neutral-500">{entry.entityType}</span>
              <span className="text-xs text-neutral-400" dir="ltr">
                {entry.entityId.length > 12 ? `…${entry.entityId.slice(-12)}` : entry.entityId}
              </span>
              <bdi className="text-xs text-neutral-500">
                {new Date(entry.createdAt).toLocaleString(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB')}
              </bdi>
            </li>
          ))}
          {entries.length === 0 ? (
            <li className="px-3 py-6 text-center text-sm text-neutral-400">{t('audit.empty')}</li>
          ) : null}
        </ul>
      </section>
    </div>
  );
}
