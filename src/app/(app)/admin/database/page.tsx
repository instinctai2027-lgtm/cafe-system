import { sql } from 'drizzle-orm';
import { getDb } from '@/db';
import { requirePagePermission } from '@/server/auth/page';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';

export const dynamic = 'force-dynamic';

/**
 * Where the data lives, for the person who has to open pgAdmin and look.
 *
 * The cafe runs its own Postgres on its own machine, so the details are the ones
 * in DATABASE_URL: host, port, database and user. The password is never shown -
 * pgAdmin asks for it, and it is the one the install printed once.
 */
function connectionFacts(): { host: string; port: string; database: string; user: string } | null {
  const url = process.env.DATABASE_URL;
  if (!url || url.startsWith('pglite:')) return null;
  try {
    const parsed = new URL(url);
    return {
      host: parsed.hostname || '127.0.0.1',
      port: parsed.port || '5432',
      database: parsed.pathname.replace(/^\//, '') || 'postgres',
      user: decodeURIComponent(parsed.username || 'postgres'),
    };
  } catch {
    return null;
  }
}

export default async function DatabasePage() {
  await requirePagePermission('admin:manage');
  const db = getDb();
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  const facts = connectionFacts();

  let version = '';
  try {
    const rows = (await db.execute(sql`select version() as version`)) as unknown as { rows: { version: string }[] };
    version = rows.rows[0]?.version ?? '';
  } catch {
    version = '';
  }

  return (
    <main className="flex max-w-2xl flex-col gap-4">
      <header>
        <h1 className="text-lg font-semibold">{t('db.title')}</h1>
        <p className="text-xs text-neutral-500">{t('db.subtitle')}</p>
      </header>

      {facts === null ? (
        <p className="rounded-xl border border-neutral-200 bg-white p-4 text-sm text-neutral-500">{t('db.none')}</p>
      ) : (
        <>
          <section className="rounded-xl border border-neutral-200 bg-white">
            <h2 className="border-b border-neutral-100 px-3 py-2 text-sm font-semibold">{t('db.connect')}</h2>
            <dl className="divide-y divide-neutral-100 text-sm">
              {([
                ['db.host', facts.host],
                ['db.port', facts.port],
                ['db.name', facts.database],
                ['db.user', facts.user],
              ] as const).map(([key, value]) => (
                <div key={key} className="flex items-center justify-between gap-3 px-3 py-2">
                  <dt className="text-neutral-500">{t(key)}</dt>
                  <dd className="font-medium" dir="ltr">
                    <bdi>{value}</bdi>
                  </dd>
                </div>
              ))}
              <div className="flex items-center justify-between gap-3 px-3 py-2">
                <dt className="text-neutral-500">{t('db.password')}</dt>
                <dd className="text-neutral-500">{t('db.passwordHidden')}</dd>
              </div>
            </dl>
          </section>

          <section className="rounded-xl border border-neutral-200 bg-white p-3 text-sm">
            <h2 className="text-sm font-semibold">{t('db.howto')}</h2>
            <ol className="mt-1 list-decimal ps-5 text-neutral-600">
              <li>{t('db.step1')}</li>
              <li>{t('db.step2')}</li>
              <li>{t('db.step3')}</li>
            </ol>
            {version ? (
              <p className="mt-2 text-[11px] text-neutral-400" dir="ltr">
                <bdi>{version.split(' on ')[0]}</bdi>
              </p>
            ) : null}
          </section>
        </>
      )}
    </main>
  );
}
