'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/**
 * Re-reads the page when the branch's orders change.
 *
 * Server-sent events carry only a change signal; the page itself is re-rendered
 * through its normal route, so the permissions and the tenant scoping are the
 * same ones the first load used. A slow interval stays as the fallback for a
 * browser or a network that will not hold the stream open.
 */
export function LiveRefresh({
  branchId,
  kioskToken,
  fallbackMs = 30_000,
}: {
  branchId: string;
  kioskToken?: string;
  fallbackMs?: number;
}) {
  const router = useRouter();

  useEffect(() => {
    const query = new URLSearchParams({ branch: branchId });
    if (kioskToken) query.set('kiosk', kioskToken);
    const source = new EventSource(`/api/events?${query.toString()}`);
    source.addEventListener('orders', () => router.refresh());
    source.onerror = () => {
      // EventSource reconnects on its own; nothing to do here.
    };
    const interval = setInterval(() => router.refresh(), fallbackMs);
    return () => {
      source.close();
      clearInterval(interval);
    };
  }, [branchId, kioskToken, router, fallbackMs]);

  return null;
}
