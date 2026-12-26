'use client';

import Link from 'next/link';

import { useI18n } from '@/lib/i18n/client';

/** Print, or go back without printing. Hidden on the printed sheet itself. */
export function PrintToolbar() {
  const { t } = useI18n();
  return (
    <div className="flex gap-2">
      <button
        type="button"
        onClick={() => window.print()}
        className="rounded-xl bg-neutral-900 px-4 py-2.5 text-sm font-medium text-white"
      >
        {t('screens.print')}
      </button>
      <Link
        href="/admin/screens"
        className="rounded-xl border border-neutral-300 px-4 py-2.5 text-sm font-medium"
      >
        {t('screens.back')}
      </Link>
    </div>
  );
}
