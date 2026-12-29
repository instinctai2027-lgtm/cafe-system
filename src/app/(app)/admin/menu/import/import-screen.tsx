'use client';

import { useState } from 'react';

import { apiFetch } from '@/lib/ui/api';
import { formatMoney } from '@/lib/ui/format';
import { errorMessage } from '@/lib/ui/error-message';
import { useI18n } from '@/lib/i18n/client';

interface Preview {
  rows: { line: number; name: string; category: string; priceMinor: number }[];
  problems: { line: number; message: string }[];
  duplicates: { line: number; message: string }[];
  newCategories: string[];
}

const SAMPLE = `name,name_ar,category,price,station,sku
Flat White,فلات وايت,Coffee,45,BAR,FW-1
Cheesecake,تشيز كيك,Desserts,60,KITCHEN,CH-1`;

/**
 * Importing the menu from a spreadsheet.
 *
 * The owner pastes the file, sees exactly what will be created - with the bad
 * rows named by line - and only then confirms. Nothing is written by the preview.
 */
export function ImportScreen({ currency }: { currency: string }) {
  const { t } = useI18n();
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  async function run(confirm: boolean) {
    setBusy(true);
    setNotice(null);
    try {
      if (confirm) {
        const data = await apiFetch<{ result: { created: number; skipped: number } }>(
          '/api/admin/menu/import',
          { method: 'POST', body: JSON.stringify({ csv, confirm: true }) },
        );
        setNotice({
          tone: 'ok',
          text: t('menuImport.done', {
            created: String(data.result.created),
            skipped: String(data.result.skipped),
          }),
        });
        setPreview(null);
        setCsv('');
      } else {
        const data = await apiFetch<{ preview: Preview }>('/api/admin/menu/import', {
          method: 'POST',
          body: JSON.stringify({ csv }),
        });
        setPreview(data.preview);
      }
    } catch (caught) {
      setNotice({ tone: 'error', text: errorMessage(caught, t, 'menuImport.failed') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-neutral-600">{t('menuImport.hint')}</p>
      <textarea
        value={csv}
        onChange={(event) => setCsv(event.target.value)}
        rows={10}
        dir="ltr"
        placeholder={SAMPLE}
        className="w-full rounded-lg border border-neutral-300 p-2 font-mono text-xs"
      />
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy || csv.trim().length === 0}
          onClick={() => void run(false)}
          className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm font-medium disabled:opacity-50"
        >
          {t('menuImport.preview')}
        </button>
        <button
          type="button"
          disabled={busy || !preview || preview.rows.length === 0 || preview.problems.length > 0}
          onClick={() => void run(true)}
          className="rounded-md bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
        >
          {t('menuImport.confirm')}
        </button>
      </div>

      {notice ? (
        <p className={notice.tone === 'ok' ? 'text-sm text-green-700' : 'text-sm text-red-600'}>
          {notice.text}
        </p>
      ) : null}

      {preview ? (
        <div className="flex flex-col gap-2">
          {preview.newCategories.length > 0 ? (
            <p className="text-xs text-neutral-600">
              {t('menuImport.newSections')}: {preview.newCategories.join(' · ')}
            </p>
          ) : null}
          {preview.problems.length > 0 ? (
            <ul className="flex flex-col gap-0.5 text-xs text-red-600">
              {preview.problems.map((problem) => (
                <li key={`p-${problem.line}`}>
                  {t('menuImport.line')} {problem.line}: {problem.message}
                </li>
              ))}
            </ul>
          ) : null}
          {preview.duplicates.length > 0 ? (
            <ul className="flex flex-col gap-0.5 text-xs text-amber-700">
              {preview.duplicates.map((row) => (
                <li key={`d-${row.line}`}>
                  {t('menuImport.line')} {row.line}: {row.message}
                </li>
              ))}
            </ul>
          ) : null}
          {preview.rows.length > 0 ? (
            <table className="w-full text-xs">
              <thead className="text-neutral-500">
                <tr>
                  <th className="text-start">{t('menuImport.line')}</th>
                  <th className="text-start">{t('menuImport.name')}</th>
                  <th className="text-start">{t('menuImport.category')}</th>
                  <th className="text-start">{t('menuImport.price')}</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => (
                  <tr key={row.line} className="border-t border-neutral-100">
                    <td>{row.line}</td>
                    <td>{row.name}</td>
                    <td>{row.category}</td>
                    <td>
                      <bdi>{formatMoney(row.priceMinor, currency)}</bdi>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
