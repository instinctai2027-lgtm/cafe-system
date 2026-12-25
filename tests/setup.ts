import { loadEnvFiles } from '@/lib/load-env';

loadEnvFiles();
(process.env as Record<string, string | undefined>).NODE_ENV = 'test';
