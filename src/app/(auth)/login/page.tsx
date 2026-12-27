import { redirect } from 'next/navigation';
import { getPageActor } from '@/server/auth/page';
import { getDb } from '@/db';
import { isSetupComplete } from '@/server/services/setup';
import { getLocale } from '@/lib/i18n/server';
import { translate } from '@/lib/i18n/dictionary';
import { LoginForm } from './login-form';
import { LanguageToggle } from '@/components/language-toggle';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  const actor = await getPageActor();
  if (actor) redirect('/');
  // A database with no cafe in it has nobody to sign in as yet.
  if (!(await isSetupComplete(getDb()))) redirect('/setup');
  const locale = await getLocale();

  return (
    <main className="flex min-h-dvh items-center justify-center px-6 py-16">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-widest text-neutral-500">
              {translate(locale, 'app.name')}
            </p>
            <h1 className="mt-1 text-2xl font-semibold">{translate(locale, 'common.signIn')}</h1>
          </div>
          <LanguageToggle />
        </div>
        <p className="mb-6 text-sm text-neutral-500">{translate(locale, 'login.staffOnly')}</p>
        <LoginForm />
      </div>
    </main>
  );
}
