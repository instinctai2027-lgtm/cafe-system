import { defineConfig } from 'drizzle-kit';
import { loadEnvFiles } from './src/lib/load-env';

loadEnvFiles();

const url = process.env.DATABASE_URL;

if (!url) {
  throw new Error(
    'DATABASE_URL is not set. Copy .env.example to .env and point it at a Postgres database ' +
      '(a local one for development, or the Neon connection string for deployment).',
  );
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: { url },
  verbose: true,
  strict: true,
});
