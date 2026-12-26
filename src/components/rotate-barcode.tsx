'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { apiFetch } from '@/lib/ui/api';
import { errorMessage } from '@/lib/ui/error-message';
import { useI18n } from '@/lib/i18n/client';

/**
 * Replaces the customer's barcode when it may have leaked.
 *
 * The old barcode stops working the moment the new one exists, because every
 * lookup reads the column.
 */
export function RotateBarcode() {
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function rotate() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch('/api/customer/barcode', { method: 'POST' });
      router.refresh();
    } catch (caught) {
      setError(errorMessage(caught, t, 'error.unknown'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 flex flex-col items-center gap-1">
      <button
        type="button"
        onClick={rotate}
        disabled={busy}
        className="text-xs text-neutral-500 underline disabled:opacity-50"
      >
        {busy ? t('common.loading') : t('c.rotateBarcode')}
      </button>
      {error ? <p className="text-xs text-red-700">{error}</p> : null}
    </div>
  );
}
