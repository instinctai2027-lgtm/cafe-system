'use client';

import { useEffect } from 'react';

/** Registers the shell service worker once the app has loaded. */
export function PwaRegister() {
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const timer = setTimeout(() => {
      void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }, 1_500);
    return () => clearTimeout(timer);
  }, []);
  return null;
}
