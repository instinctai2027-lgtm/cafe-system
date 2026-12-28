'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

/**
 * Re-reads the order's status page every few seconds.
 *
 * The page is public and shows one order, so it re-reads itself instead of
 * listening to the branch's stream: a customer watching their order should not
 * need a session, and one order's status is a small page to re-render.
 */
export function StatusPoller({ intervalMs = 10_000 }: { intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), intervalMs);
    return () => clearInterval(timer);
  }, [router, intervalMs]);
  return null;
}
