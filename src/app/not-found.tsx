import Link from 'next/link';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';

export default async function NotFound() {
  const locale = await getLocale();
  const t = (key: Parameters<typeof translate>[1]) => translate(locale, key);
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-lg font-semibold">{t('notFound.title')}</h1>
      <p className="max-w-md text-sm text-neutral-500">{t('notFound.body')}</p>
      <Link href="/" className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white">
        {t('error.home')}
      </Link>
    </main>
  );
}
