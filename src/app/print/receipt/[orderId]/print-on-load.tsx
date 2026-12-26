'use client';

import { useEffect } from 'react';

/** Opens the browser's print dialog once the receipt has rendered. */
export function PrintOnLoad() {
  useEffect(() => {
    const timer = setTimeout(() => window.print(), 400);
    return () => clearTimeout(timer);
  }, []);
  return null;
}
