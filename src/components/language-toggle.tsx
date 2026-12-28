'use client';

import { useI18n } from '@/lib/i18n/client';

/** One-tap switch between Arabic and English; the label is the other language. */
export function LanguageToggle({ className = '' }: { className?: string }) {
  const { locale, setLocale } = useI18n();
  return (
    <button
      type="button"
      onClick={() => setLocale(locale === 'ar' ? 'en' : 'ar')}
      className={`rounded-md border border-neutral-300 px-2.5 py-1 text-xs font-medium text-neutral-700 hover:bg-neutral-100 ${className}`}
      aria-label={locale === 'ar' ? 'Switch to English' : 'التبديل للعربية'}
    >
      {locale === 'ar' ? 'English' : 'العربية'}
    </button>
  );
}
