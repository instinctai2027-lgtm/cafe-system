import type { MetadataRoute } from 'next';

/**
 * Installable PWA manifest. The waiter screens run on tablets that may lose
 * connectivity mid-service, so the app has to live on the device rather than
 * only in a browser tab.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Cafe System',
    short_name: 'Cafe System',
    description: 'Waiter, kitchen, cashier and admin screens for a multi-branch cafe.',
    start_url: '/',
    display: 'standalone',
    background_color: '#fafafa',
    theme_color: '#111827',
    orientation: 'any',
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
  };
}
