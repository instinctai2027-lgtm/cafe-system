import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';

export const dynamic = 'force-dynamic';

/**
 * The customer site's front door.
 *
 * Without a branch there is no organisation to show, and guessing one would be a
 * tenant leak waiting to happen, so this page asks the customer to scan the code
 * on their table instead. Every real entry point carries a branch or a table token.
 */
export default async function ShopHomePage() {
  const locale = await getLocale();
  return (
    <main className="mx-auto flex max-w-md flex-col gap-3 px-6 py-16 text-center">
      <h1 className="text-xl font-semibold">{translate(locale, 'shop.title')}</h1>
      <p className="text-sm text-neutral-600">{translate(locale, 'shop.scanToStart')}</p>
    </main>
  );
}
