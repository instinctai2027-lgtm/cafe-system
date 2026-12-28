'use client';

import { useEffect, useRef } from 'react';

/**
 * The order's own barcode.
 *
 * Code 128, drawn by JsBarcode into a canvas: a scanner at the counter reads it
 * and types the number, which is what the cashier's search field expects. The
 * value is the order number alone, so nothing about the customer travels in the
 * barcode.
 */
export function OrderBarcode({ value, height = 56, width = 2 }: { value: string; height?: number; width?: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const JsBarcode = (await import('jsbarcode')).default;
      if (cancelled || !ref.current) return;
      JsBarcode(ref.current, value, {
        format: 'CODE128',
        displayValue: false,
        height,
        width,
        margin: 0,
        background: '#ffffff',
        lineColor: '#111111',
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [value, height, width]);

  return <canvas ref={ref} className="mx-auto block max-w-full" aria-label={`order ${value}`} />;
}
