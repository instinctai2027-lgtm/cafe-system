'use client';

import { useEffect, useState } from 'react';

type Theme = 'system' | 'dark' | 'light';

/**
 * The customer's own light/dark switch.
 *
 * 'system' follows the phone, which is what most people want; the two explicit
 * choices are for somebody reading a menu in bed or in the sun. The choice is
 * kept on the device and applied before the first paint by the script in the
 * layout, so the page never flashes the other theme.
 */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>('system');

  useEffect(() => {
    const stored = window.localStorage.getItem('theme');
    if (stored === 'dark' || stored === 'light' || stored === 'system') setTheme(stored);
  }, []);

  function apply(next: Theme) {
    setTheme(next);
    window.localStorage.setItem('theme', next);
    document.documentElement.dataset.theme = next;
  }

  const order: Theme[] = ['system', 'light', 'dark'];
  const label = theme === 'system' ? '◐' : theme === 'dark' ? '☾' : '☀';

  return (
    <button
      type="button"
      onClick={() => apply(order[(order.indexOf(theme) + 1) % order.length] ?? 'system')}
      aria-label={theme}
      title={theme}
      className="rounded-md border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700"
    >
      {label}
    </button>
  );
}
