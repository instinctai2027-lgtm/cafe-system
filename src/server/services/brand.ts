import { eq } from 'drizzle-orm';
import QRCode from 'qrcode';

import type { Db } from '@/db';
import { organizations } from '@/db/schema';

/**
 * The cafe's brand mark, in one place.
 *
 * One logo per organisation, stored in its row, read by every screen. Nothing
 * here writes to disk: a free host has no durable filesystem, and a logo that
 * disappears on the next deploy is worse than no logo.
 */

/** A PNG or SVG data URL, capped so a row stays small and the pages stay fast. */
const MAX_LOGO_BYTES = 256 * 1024;

export function parseLogoDataUrl(value: string): string {
  const match = /^data:image\/(png|svg\+xml|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(value.trim());
  if (!match) throw new Error('The logo must be a PNG, JPEG or SVG image.');
  const bytes = Math.floor((match[2]!.length * 3) / 4);
  if (bytes > MAX_LOGO_BYTES) throw new Error('The logo is too large (256 KB maximum).');
  return value.trim();
}

export async function getBrandLogo(db: Db, tenantId: string): Promise<string | null> {
  const rows = await db
    .select({ logo: organizations.logoDataUrl })
    .from(organizations)
    .where(eq(organizations.id, tenantId))
    .limit(1);
  return rows[0]?.logo ?? null;
}

export async function setBrandLogo(db: Db, tenantId: string, logo: string | null): Promise<void> {
  await db
    .update(organizations)
    .set({ logoDataUrl: logo, updatedAt: new Date() })
    .where(eq(organizations.id, tenantId));
}

export interface QrOptions {
  /** Shown inside the code, in place of the logo when there is none. */
  fallbackText?: string;
  logo?: string | null;
}

/**
 * A QR code with the brand mark carved into its centre.
 *
 * The centre modules are removed from the matrix and the logo sits in the gap -
 * a hole in the code, not a picture pasted on top of it. Error correction is set
 * to H (30% recoverable) so the code still reads, and every caller is expected to
 * decode the result rather than assume it works.
 */
export function qrWithBrand(text: string, options: QrOptions = {}): string {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'H' });
  const size = qr.modules.size;
  const data = qr.modules.data;
  const hole = Math.max(3, Math.round(size * 0.24));
  const start = Math.floor((size - hole) / 2);
  const end = start + hole;

  let rects = '';
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (!data[y * size + x]) continue;
      if (x >= start && x < end && y >= start && y < end) continue;
      rects += `<rect x="${x}" y="${y}" width="1" height="1"/>`;
    }
  }

  const pad = 1;
  const holeSize = hole + pad * 2;
  const holeX = start - pad;
  const holeY = start - pad;
  const inner = options.logo
    ? `<image href="${options.logo}" x="${start}" y="${start}" width="${hole}" height="${hole}" preserveAspectRatio="xMidYMid meet"/>`
    : `<circle cx="${start + hole / 2}" cy="${start + hole / 2}" r="${hole * 0.46}" fill="#111111"/>
       <text x="${start + hole / 2}" y="${start + hole / 2}" text-anchor="middle" dominant-baseline="central"
         font-family="Georgia, serif" font-size="${hole * 0.5}" fill="#C8A97E">${options.fallbackText ?? '·'}</text>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges">
    <rect width="${size}" height="${size}" fill="#ffffff"/>
    <g fill="#111111">${rects}</g>
    <rect x="${holeX}" y="${holeY}" width="${holeSize}" height="${holeSize}" fill="#ffffff" rx="${holeSize * 0.12}"/>
    ${inner}
  </svg>`;
}
