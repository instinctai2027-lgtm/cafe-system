import { headers } from 'next/headers';
import { customerBaseUrl } from '@/lib/public-url';
import { readPublicLink } from '@/server/services/public-link';
import QRCode from 'qrcode';

import { getDb } from '@/db';
import { requirePagePermission } from '@/server/auth/page';
import { listScreens } from '@/server/services/screens-admin';
import { getBrandLogo, qrWithBrand } from '@/server/services/brand';
import { resolveTenantScope } from '@/server/auth/actor';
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
  // A printed table code is scanned by a customer, so it carries the customer
  // site's address, not the staff system's.
  const link = await readPublicLink(db, actor.tenantId ?? '');
  const baseUrl = link.effective ?? customerBaseUrl(host, proto);

  const logo = await getBrandLogo(db, resolveTenantScope(actor, actor.tenantId));
  const branches = await listScreens(db, actor);
  const branch = branches.find((entry) => entry.branchId === branchParam) ?? branches[0] ?? null;
  const tables = (branch?.tables ?? []).filter((entry) => !tableParam || entry.id === tableParam);

  const cards = await Promise.all(
    tables.map(async (entry) => ({
      id: entry.id,
      label: entry.label,
      detail: entry.detail,
      url: `${baseUrl}${entry.path}`,
      // The brand mark sits inside the code itself, and the fallback is the
      // branch's initial until a logo is uploaded.
      qr: qrWithBrand(`${baseUrl}${entry.path}`, {
        logo,
        fallbackText: (branch?.branchName ?? 'C').slice(0, 1),
      }),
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
                background: '#111111',
                color: '#f5f5f5',
                overflow: 'hidden',
                breakInside: 'avoid',
                pageBreakInside: 'avoid',
                padding: '7mm 7mm 0',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div>
                  <p style={{ fontSize: '12.5pt', fontWeight: 600, letterSpacing: '0.06em', color: '#C8A97E', margin: 0 }}>
                    {branch?.branchName}
                  </p>
                  <p style={{ fontSize: '7pt', letterSpacing: '0.26em', color: '#7c6a52', margin: '1.5mm 0 0' }}>
                    CAFE · ORDER
                  </p>
                </div>
                <span
                  style={{
                    width: '9mm',
                    height: '9mm',
                    border: '0.4mm solid #C8A97E',
                    borderRadius: '50%',
                    color: '#C8A97E',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '10pt',
                  }}
                >
                  ✦
                </span>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3mm', marginTop: '6mm' }}>
                {/* English first, Arabic under it: what the code is for, in two lines. */}
                <p style={{ fontSize: '10.5pt', letterSpacing: '0.04em', color: '#e8e8e8', margin: 0, textAlign: 'center' }}>
                  Scan for ordering &amp; menu
                </p>
                <div style={{ background: '#ffffff', padding: '5mm', borderRadius: '4mm', width: '78%' }}>
                  <div
                    aria-hidden="true"
                    className="[&>svg]:h-full [&>svg]:w-full"
                    dangerouslySetInnerHTML={{ __html: card.qr }}
                  />
                </div>
                <p style={{ fontSize: '8.5pt', color: '#a3a3a3', margin: 0, textAlign: 'center' }}>
                  {t('screens.printHint')}
                </p>
              </div>

              <div
                style={{
                  marginTop: 'auto',
                  paddingTop: '4mm',
                  paddingBottom: '6mm',
                  borderTop: '0.3mm solid #3a3a3a',
                  display: 'flex',
                  alignItems: 'flex-end',
                  justifyContent: 'space-between',
                }}
              >
                <p style={{ fontSize: '34pt', fontWeight: 700, lineHeight: 1, color: '#C8A97E', margin: 0 }}>
                  {card.label}
                </p>
                <p style={{ fontSize: '8pt', color: '#a3a3a3', margin: 0, textAlign: 'start', lineHeight: 1.5 }}>
                  {t('screens.printTable')} {card.label}
                </p>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
