import type { Metadata, Viewport } from 'next';
import './globals.css';
import { PwaRegister } from '@/components/pwa-register';
import { I18nProvider } from '@/lib/i18n/client';
import { getLocale } from '@/lib/i18n/server';
import { directionFor } from '@/lib/i18n/dictionary';

export const metadata: Metadata = {
  applicationName: 'Cafe System',
  manifest: '/manifest.webmanifest',
  title: 'Cafe System',
  description: 'Multi-tenant, multi-branch cafe operations: orders, kitchen, cashier and reporting.',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  themeColor: '#111827',
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  const dir = directionFor(locale);

  return (
    <html lang={locale} dir={dir}>
      <body className="min-h-dvh bg-neutral-50 text-neutral-900 antialiased">
        <PwaRegister />
        <I18nProvider locale={locale}>{children}</I18nProvider>
      </body>
    </html>
  );
}
