import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FlatCompat } from '@eslint/eslintrc';

/**
 * ESLint for the whole repository.
 *
 * Next's own rules (`next/core-web-vitals`) plus TypeScript, run through the
 * compatibility layer because eslint-config-next still ships the legacy
 * `extends` form. Generated output is ignored: linting `.next` or a build
 * artefact only produces noise nobody can act on.
 */
const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

const config = [
  {
    ignores: [
      '.next/**',
      'node_modules/**',
      'next-env.d.ts',
      'coverage/**',
      'public/**',
      'scripts/**/*.mjs',
      'drizzle/**',
    ],
  },
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    // One-off operational scripts talk to the database through raw SQL and
    // deliberately keep their row types loose; they are not part of the app.
    files: ['scripts/**/*.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
  {
    rules: {
      // The app is Arabic-first: a straight apostrophe inside JSX text is
      // ordinary punctuation, not an escaping bug.
      'react/no-unescaped-entities': 'off',
      // An argument a stub has to accept but does not use is written `_name`.
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
];

export default config;
