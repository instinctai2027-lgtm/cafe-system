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
              className="print-card"
              style={{
                height: '137mm',
                display: 'flex',
                flexDirection: 'column',
                border: '1px dashed #b3b3b3',
                background: '#ffffff',
                overflow: 'hidden',
                breakInside: 'avoid',
                pageBreakInside: 'avoid',
              }}
            >
              {/* Brand band. It reads as a dark bar when backgrounds print, and as a
                  plain rule when they do not, so the card never comes out broken. */}
              <div
                style={{
                  background: '#171717',
                  color: '#ffffff',
                  padding: '6mm 7mm',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '4mm',
                }}
              >
                <div>
                  <p style={{ fontSize: '13pt', fontWeight: 700, letterSpacing: '0.01em', margin: 0 }}>
                    {branch?.branchName}
                  </p>
                  <p style={{ fontSize: '7.5pt', color: '#d4d4d4', margin: '1mm 0 0' }}>
                    {t('screens.printBrand')}
                  </p>
                </div>
                <span
                  style={{
                    fontSize: '7pt',
                    letterSpacing: '0.18em',
                    textTransform: 'uppercase',
                    color: '#a3a3a3',
                    border: '0.4mm solid #404040',
                    borderRadius: '2mm',
                    padding: '1.5mm 2.5mm',
                    whiteSpace: 'nowrap',
                  }}
                >
                  QR
                </span>
              </div>

              <div style={{ padding: '6mm 7mm 0', display: 'flex', justifyContent: 'center' }}>
                <div
                  aria-hidden="true"
                  style={{ width: '62%' }}
                  className="[&>svg]:h-full [&>svg]:w-full"
                  dangerouslySetInnerHTML={{ __html: card.qr }}
                />
              </div>

              <div
                style={{
                  marginTop: 'auto',
                  padding: '5mm 7mm 7mm',
                  display: 'flex',
                  alignItems: 'flex-end',
                  justifyContent: 'space-between',
                  gap: '4mm',
                }}
              >
                <div>
                  <p style={{ fontSize: '8pt', color: '#737373', margin: 0, letterSpacing: '0.08em' }}>
                    {t('screens.printTable')}
                  </p>
                  <p style={{ fontSize: '40pt', fontWeight: 800, lineHeight: 1, margin: 0, letterSpacing: '-0.02em' }}>
                    {card.label}
                  </p>
                </div>
                <p style={{ fontSize: '8.5pt', color: '#525252', margin: 0, textAlign: 'start', lineHeight: 1.5 }}>
                  {t('screens.printHint')}
                </p>
              </div>
              <div style={{ height: '3mm', background: '#171717' }} />
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
