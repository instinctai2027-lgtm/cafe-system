'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';

import { apiFetch } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';
import { errorMessage } from '@/lib/ui/error-message';

/** The cafe's name: the customer display and the printed card both read it. */
export function CafeName({ initial }: { initial: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState(initial);
  const [message, setMessage] = useState<string | null>(null);

  return (
    <form
      className="flex flex-wrap items-end gap-2 rounded-xl border border-neutral-200 bg-white p-3"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          try {
            await apiFetch('/api/admin/organization', {
              method: 'PATCH',
              body: JSON.stringify({ name: name.trim() }),
            });
            setMessage(t('cafe.saved'));
            router.refresh();
          } catch (caught) {
            setMessage(errorMessage(caught, t, 'cafe.saveFailed'));
          }
        });
      }}
    >
      <label className="flex flex-1 flex-col gap-1 text-xs">
        <span className="text-neutral-500">{t('cafe.name')}</span>
        <input
          className="rounded-md border border-neutral-300 px-2 py-2 text-base font-medium"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <button
        type="submit"
        disabled={pending || name.trim().length < 2}
        className="rounded-md border border-neutral-900 bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        {t('branches.save')}
      </button>
      {message ? <span className="text-xs text-neutral-500">{message}</span> : null}
    </form>
  );
}
