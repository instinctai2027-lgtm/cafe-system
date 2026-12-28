import { headers } from 'next/headers';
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
  // The nonce the middleware put on this request's policy: an inline script
  // without it is refused by the browser, which is what the theme script was.
  const nonce = (await headers()).get('x-nonce') ?? undefined;

  return (
    <html lang={locale} dir={dir} data-theme="system">
      <head>
        {/*
          The customer's light/dark choice is read before the first paint, so a
          page never flashes the other theme while the switch catches up.
        */}
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem('theme');if(t==='dark'||t==='light'||t==='system'){document.documentElement.dataset.theme=t;}}catch(e){}`,
          }}
        />
      </head>
      <body className="min-h-dvh bg-neutral-50 text-neutral-900 antialiased">
        <PwaRegister />
        <I18nProvider locale={locale}>{children}</I18nProvider>
      </body>
    </html>
  );
}
