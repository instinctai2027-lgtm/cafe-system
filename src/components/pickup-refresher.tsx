'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/**
 * Keeps the pickup screen current without anyone touching it.
 *
 * A plain refresh every ten seconds until the real-time channel lands: the page
 * is server-rendered from the database, so a refresh is the honest way to show
 * the current list rather than a cached one.
 */
export function PickupRefresher({ intervalMs = 10_000 }: { intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => router.refresh(), intervalMs);
    return () => clearInterval(id);
  }, [router, intervalMs]);
  return null;
}
