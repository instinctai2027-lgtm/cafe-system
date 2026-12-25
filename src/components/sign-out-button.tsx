'use client';

import { useRouter } from 'next/navigation';
import { apiFetch } from '@/lib/ui/api';
import { useI18n } from '@/lib/i18n/client';

export function SignOutButton() {
  const router = useRouter();
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="rounded-md border border-neutral-300 px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
      onClick={async () => {
        await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
        router.replace('/login');
        router.refresh();
      }}
    >
      {t('common.signOut')}
    </button>
  );
}
