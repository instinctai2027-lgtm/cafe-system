import { headers } from 'next/headers';
import QRCode from 'qrcode';

import { getDb } from '@/db';
import { requirePagePermission } from '@/server/auth/page';
import { listScreens } from '@/server/services/screens-admin';
import { getLocale } from '@/lib/i18n/server';
import { customerBaseUrl } from '@/lib/public-url';
import { readPublicLink } from '@/server/services/public-link';
import { translate } from '@/lib/i18n/dictionary';
import { ScreensAdmin } from './screens-admin';

export const dynamic = 'force-dynamic';

/**
 * Every screen and printed code a branch runs on, generated from inside the app.
 *
 * Each entry is a full link plus a QR of that link, made here with a local
 * library: a link that carries a screen token must never be handed to an outside
 * image service to be drawn.
 */
export default async function ScreensPage() {
  const actor = await requirePagePermission('admin:manage');
  const db = getDb();
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);

  const headerList = await headers();
  const host = headerList.get('x-forwarded-host') ?? headerList.get('host') ?? 'localhost:3000';
  const proto = headerList.get('x-forwarded-proto') ?? 'http';
  const baseUrl = `${proto}://${host}`;
  // Menu and table codes are for customers, so they point at the customer site;
  // the pickup screen and the cashier displays stay on the staff system.
  // A saved public address (an ngrok tunnel) wins over the request's own host: the
  // codes are scanned from outside, where this host does not resolve.
  const link = await readPublicLink(db, actor.tenantId ?? '');
  const publicBaseUrl = link.effective ?? customerBaseUrl(host, proto);

  const siteEntry = {
    kind: 'shop' as const,
    id: 'site',
    label: 'الموقع العام',
    detail: '',
    path: '/shop',
    url: `${publicBaseUrl}/shop`,
    qr: await QRCode.toString(`${publicBaseUrl}/shop`, { type: 'svg', margin: 0, width: 160 }),
  };

  const branches = await listScreens(db, actor);
  const withCodes = await Promise.all(
    branches.map(async (branch) => ({
      ...branch,
      shop: {
        ...branch.shop,
        url: `${publicBaseUrl}${branch.shop.path}`,
        qr: await QRCode.toString(`${publicBaseUrl}${branch.shop.path}`, { type: 'svg', margin: 0, width: 160 }),
      },
      pickup: branch.pickup
        ? { ...branch.pickup, url: `${baseUrl}${branch.pickup.path}`, qr: await QRCode.toString(`${baseUrl}${branch.pickup.path}`, { type: 'svg', margin: 0, width: 160 }) }
        : null,
      displays: await Promise.all(
        branch.displays.map(async (entry) => ({
          ...entry,
          url: `${baseUrl}${entry.path}`,
          qr: await QRCode.toString(`${baseUrl}${entry.path}`, { type: 'svg', margin: 0, width: 160 }),
        })),
      ),
      tables: await Promise.all(
        branch.tables.map(async (entry) => ({
          ...entry,
          url: `${publicBaseUrl}${entry.path}`,
          qr: await QRCode.toString(`${publicBaseUrl}${entry.path}`, { type: 'svg', margin: 0, width: 160 }),
        })),
      ),
    })),
  );

  return (
    <div className="flex flex-col gap-4">
      <header>
        <h1 className="text-xl font-semibold">{t('screens.title')}</h1>
        <p className="text-sm text-neutral-500">{t('screens.subtitle')}</p>
      </header>
      <ScreensAdmin site={siteEntry} branches={withCodes} />
    </div>
  );
}
