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
  // `pg` stays external: it is used only on the Node runtime.
  // A self-contained server folder for the cafe's own machine: the offline bundle
  // ships that folder instead of the whole dependency tree.
  output: 'standalone',
  serverExternalPackages: ['pg'],
  // Lint is checked on its own; types are not skipped: a build that ignores a
  // type error ships a screen that throws at runtime, which is exactly how the
  // menu screen once shipped with an undefined `index`.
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
              // React's development build compiles components with eval, so the
              // dev server needs it; the production bundle is served without it.
              process.env.NODE_ENV === 'production'
                ? "script-src 'self' 'unsafe-inline'"
                : "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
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
