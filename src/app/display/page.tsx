'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

import { useI18n } from '@/lib/i18n/client';

/**
 * A display that was opened without a token.
 *
 * A paired screen keeps its token on the device, so this page is what a restart
 * or a re-opened browser lands on: it reads the stored token and goes straight
 * back to that cashier's screen. A device that was never paired says so, and asks
 * for the QR once.
 */
export default function DisplayRootPage() {
  const router = useRouter();
  const { t } = useI18n();
  const [paired, setPaired] = useState<boolean | null>(null);

  useEffect(() => {
    let token: string | null = null;
    try {
      token = window.localStorage.getItem('cafe.display.token');
    } catch {
      token = null;
    }
    if (token) {
      router.replace(`/display/${encodeURIComponent(token)}`);
      setPaired(true);
      return;
    }
    setPaired(false);
  }, [router]);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-neutral-950 p-10 text-center text-white">
      <p className="text-lg text-neutral-300">{paired ? t('display.reconnecting') : t('display.scanToPair')}</p>
    </main>
  );
}
