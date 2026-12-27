import { redirect } from 'next/navigation';
import { getDb } from '@/db';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { isSetupComplete } from '@/server/services/setup';
import { LanguageToggle } from '@/components/language-toggle';
import { SetupForm } from './setup-form';

export const dynamic = 'force-dynamic';

/**
 * First run only.
 *
 * A database with no organisation in it has no users to sign in as, so this is
 * the one screen that answers without a session. As soon as the cafe exists it
 * closes itself and points at the login page.
 */
export default async function SetupPage() {
  if (await isSetupComplete(getDb())) redirect('/login');
  const locale = await getLocale();

  return (
    <main className="flex min-h-dvh items-center justify-center px-6 py-12">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-widest text-neutral-500">
              {translate(locale, 'app.name')}
            </p>
            <h1 className="mt-1 text-2xl font-semibold">{translate(locale, 'setup.title')}</h1>
          </div>
          <LanguageToggle />
        </div>
        <p className="mb-6 text-sm text-neutral-500">{translate(locale, 'setup.subtitle')}</p>
        <SetupForm />
      </div>
    </main>
  );
}
