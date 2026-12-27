import type { NextConfig } from 'next';

/**
 * One list drives both image optimisation and the CSP.
 *
 * A host that is allowed to serve an image but is missing from `img-src` fails
 * silently in the browser, which is worse than not having the setting at all, so
 * `MENU_IMAGE_HOSTS` is read once here and used for both.
 */
const menuImageHosts = (process.env.MENU_IMAGE_HOSTS ?? '')
  .split(',')
  .map((host) => host.trim())
  .filter(Boolean);

const imgSrc = ["'self'", 'data:', 'blob:', ...menuImageHosts.map((host) => `https://${host}`)].join(' ');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // `pg` is a native-ish package used only on the Node runtime for local/self-hosted
  // Postgres. Keeping it external stops Next from trying to bundle it.
  // `@electric-sql/pglite` ships a WebAssembly build and resolves its own files at
  // runtime; bundling it breaks those paths, so it stays external like `pg`.
  // A self-contained server folder for the cafe's own machine: the offline bundle
  // ships that folder instead of the whole dependency tree.
  output: 'standalone',
  serverExternalPackages: ['pg', '@electric-sql/pglite'],
  // Types and lint are checked by `npx tsc --noEmit` and eslint on their own; running
  // them again inside the build only doubles the wait on a slow machine.
  typescript: { ignoreBuildErrors: true },
  eslint: { ignoreDuringBuilds: true },
  images: {
    // Menu images can come from local files under /public or from hosts the tenant
    // configures. The hosts are never hardcoded: set MENU_IMAGE_HOSTS to a
    // comma-separated list (for example "cdn.example.com,images.example.net") and
    // Next will optimise and cache those images. Empty means local files only.
    remotePatterns: menuImageHosts.map((hostname) => ({ protocol: 'https' as const, hostname })),
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          {
            key: 'Content-Security-Policy',
            value: [
              "default-src 'self'",
              "script-src 'self' 'unsafe-inline'",
              "style-src 'self' 'unsafe-inline'",
              `img-src ${imgSrc}`,
              "font-src 'self' data:",
              "connect-src 'self'",
              "frame-ancestors 'none'",
              "base-uri 'self'",
              "form-action 'self'",
            ].join('; '),
          },
        ],
      },
    ];
  },
};

export default nextConfig;
