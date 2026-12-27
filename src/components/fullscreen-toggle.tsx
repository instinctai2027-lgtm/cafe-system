'use client';

import { useEffect, useState } from 'react';

import { useI18n } from '@/lib/i18n/client';

/**
 * Full screen for a fixed device: the customer display, the pickup screen, the till.
 *
 * A cafe screen should show the screen and nothing else, so the button asks the
 * browser for full screen and the app hides its own header while it is on (see
 * the `:fullscreen` rules in globals.css). Escape and the same button both leave
 * it, so there is never a state the person cannot get out of.
 *
 * `supported` is checked after mount, not during render: the API is missing on
 * some embedded browsers, and a button that does nothing is worse than no button.
 */
export function FullscreenToggle({ className = '' }: { className?: string }) {
  const { t } = useI18n();
  const [supported, setSupported] = useState(false);
  const [active, setActive] = useState(false);

  useEffect(() => {
    setSupported(Boolean(document.documentElement.requestFullscreen));
    const onChange = () => setActive(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  if (!supported) return null;

  const toggle = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      // The browser refused (no user gesture, kiosk policy). Nothing to do but
      // leave the screen as it is.
    }
  };

  const label = active ? t('common.exitFullscreen') : t('common.fullscreen');

  return (
    <button
      type="button"
      onClick={() => void toggle()}
      aria-label={label}
      title={label}
      aria-pressed={active}
      className={`inline-flex h-9 w-9 items-center justify-center rounded-lg border border-current/20 text-current/70 transition-colors hover:text-current ${className}`}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4">
        {active ? (
          <>
            <path d="M9 3v6H3" />
            <path d="M15 3v6h6" />
            <path d="M9 21v-6H3" />
            <path d="M15 21v-6h6" />
          </>
        ) : (
          <>
            <path d="M3 9V3h6" />
            <path d="M21 9V3h-6" />
            <path d="M3 15v6h6" />
            <path d="M21 15v6h-6" />
          </>
        )}
      </svg>
    </button>
  );
}
