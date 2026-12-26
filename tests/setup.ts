import { loadEnvFiles } from '@/lib/load-env';

loadEnvFiles();
(process.env as Record<string, string | undefined>).NODE_ENV = 'test';

/**
 * Point the app's own connection at the throwaway test database too.
 *
 * Most code takes a database handle as an argument, but a few paths reach for
 * the module-level connection on purpose (the rate limiter counts on its own
 * connection so a failed attempt is not rolled back with the transaction it
 * guarded). Without this, those paths would write to the development database
 * during a test run.
 */
if (process.env.TEST_DATABASE_URL) {
  (process.env as Record<string, string | undefined>).DATABASE_URL = process.env.TEST_DATABASE_URL;
}
