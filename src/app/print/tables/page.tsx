import { headers } from 'next/headers';
import QRCode from 'qrcode';

import { getDb } from '@/db';
import { requirePagePermission } from '@/server/auth/page';
import { listScreens } from '@/server/services/screens-admin';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { PrintToolbar } from './print-toolbar';

export const dynamic = 'force-dynamic';

/**
 * Printable table codes.
 *
 * Four cards per A4 sheet (each one A6), so a branch prints its whole floor on
 * one or two sheets, cuts along the card edges and sticks each code on its table.
 * A single table can be printed on its own with ?table=<id>.
 *
 * The QR is drawn here by the local library; the link it encodes is the table's
 * ordering address, which carries that table's token.
 */
export default async function PrintTableCodesPage({
  searchParams,
}: {
  searchParams: Promise<{ branch?: string; table?: string }>;
}) {
  const actor = await requirePagePermission('admin:manage');
  const { branch: branchParam, table: tableParam } = await searchParams;
  const db = getDb();
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
    translate(locale, key, values);

  const headerList = await headers();
  const host = headerList.get('x-forwarded-host') ?? headerList.get('host') ?? 'localhost:3000';
  const proto = headerList.get('x-forwarded-proto') ?? 'http';
  const baseUrl = `${proto}://${host}`;

  const branches = await listScreens(db, actor);
  const branch = branches.find((entry) => entry.branchId === branchParam) ?? branches[0] ?? null;
  const tables = (branch?.tables ?? []).filter((entry) => !tableParam || entry.id === tableParam);

  const cards = await Promise.all(
    tables.map(async (entry) => ({
      id: entry.id,
      label: entry.label,
      detail: entry.detail,
      url: `${baseUrl}${entry.path}`,
      qr: await QRCode.toString(`${baseUrl}${entry.path}`, { type: 'svg', margin: 0, width: 480, errorCorrectionLevel: 'M' }),
    })),
  );

  return (
    <div className="print-sheet-root">
      <style
        dangerouslySetInnerHTML={{
          __html: `
            @page { size: A4 portrait; margin: 8mm; }
            @media print {
              /* The app's own print rules hide everything except a receipt; this
                 page prints its own sheet instead. It lives outside the app layout,
                 so there is no navigation to hide. */
              body * { visibility: visible !important; }
              body { margin: 0 !important; }
              .print-chrome { display: none !important; }
              .print-sheet { display: grid !important; grid-template-columns: 1fr 1fr; gap: 0; }
              .print-sheet { grid-auto-rows: 137mm; }
              .print-card {
                break-inside: avoid;
                page-break-inside: avoid;
                /* A4 with 8mm margins leaves 281mm of height: two rows of 137mm plus
                   the gap fit exactly, so four cards land on one sheet. */
                height: 137mm;
                aspect-ratio: auto !important;
                border: 1px dashed #b3b3b3 !important;
                border-radius: 0 !important;
              }
            }
          `,
        }}
      />
      <div className="print-chrome mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">{t('screens.printTitle')}</h1>
          <p className="text-sm text-neutral-500">
            {branch?.branchName ?? ''} · {t('screens.printCount', { count: String(cards.length) })}
          </p>
        </div>
        <PrintToolbar />
      </div>

      {cards.length === 0 ? (
        <p className="text-sm text-neutral-500">{t('screens.printEmpty')}</p>
      ) : (
        <div className="print-sheet grid grid-cols-2 gap-3">
          {cards.map((card) => (
            <article
              key={card.id}
              className="print-card flex flex-col items-center justify-center gap-3 rounded-2xl border border-neutral-200 bg-white p-4 text-center"
              style={{ aspectRatio: '105 / 148' }}
            >
              <p className="text-sm font-semibold text-neutral-500">{branch?.branchName}</p>
              <div
                aria-hidden="true"
                className="w-[62%] [&>svg]:h-full [&>svg]:w-full"
                dangerouslySetInnerHTML={{ __html: card.qr }}
              />
              <p className="text-4xl font-bold tracking-wide">{card.label}</p>
              <p className="text-xs text-neutral-500">{t('screens.printHint')}</p>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
