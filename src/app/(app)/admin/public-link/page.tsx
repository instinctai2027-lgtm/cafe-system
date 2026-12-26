import { getDb } from '@/db';
import { requirePagePermission } from '@/server/auth/page';
import { readPublicLink } from '@/server/services/public-link';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { PublicLinkScreen } from './public-link-screen';

export const dynamic = 'force-dynamic';

/**
 * The public address, and what depends on it.
 *
 * A tunnel address changes whenever it is restarted, and every printed table code
 * carries it. This page shows what is stored, what the tunnel says right now, and
 * says plainly when the two disagree - because a table code that points at a dead
 * address is a code nobody can scan.
 */
export default async function PublicLinkPage() {
  const actor = await requirePagePermission('admin:manage');
  const db = getDb();
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  if (!actor.tenantId) return <p className="text-sm text-neutral-500">{t('common.noBranch')}</p>;

  const link = await readPublicLink(db, actor.tenantId);

  return (
    <PublicLinkScreen
      stored={link.stored}
      live={link.live}
      effective={link.effective}
      stale={link.stale}
    />
  );
}
