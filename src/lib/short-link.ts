/**
 * Short, readable addresses for the things a customer has to type or scan.
 *
 * A printed code carries a link somebody may read out loud across a counter, so
 * the table address is the branch and the table number instead of a random
 * token: `/t/costa-3` says where it goes. The long token address keeps working
 * (the short one redirects to it), so a code printed months ago still opens.
 */

import { createHash } from 'node:crypto';

/** Folds a name into an ASCII slug: lowercase letters, digits and single dashes. */
export function slugify(value: string): string {
  return value
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

/**
 * The branch part of a table address.
 *
 * The branch's own code is the stable choice: it is ASCII, it does not change
 * when the cafe renames itself, and it is already unique inside the cafe. A
 * branch whose code folds to nothing (a code written in Arabic, say) falls back
 * to its name, and a branch with neither falls back to the first six characters
 * of its id so the address is never empty.
 */
export function branchSlug(branch: { code?: string | null; name?: string | null; id?: string | null }): string {
  const fromCode = slugify(branch.code ?? '');
  if (fromCode) return fromCode;
  const fromName = slugify(branch.name ?? '');
  if (fromName) return fromName;
  return slugify((branch.id ?? '').slice(0, 6)) || 'branch';
}

/** The table number as it appears in the address: `A-3` stays `a-3`. */
export function tableSlug(tableNumber: string): string {
  return slugify(tableNumber) || 'table';
}

/** `/t/costa-3` for branch `costa`, table `3`. */
export function tablePath(branch: { code?: string | null; name?: string | null; id?: string | null }, tableNumber: string): string {
  return `/t/${branchSlug(branch)}-${tableSlug(tableNumber)}`;
}

/**
 * Splits a table address back into its branch and table parts.
 *
 * The table number is the last dash-separated piece, so a branch slug that
 * itself contains dashes (`sheikh-zayed`) still reads correctly.
 */
export function parseTableSlug(value: string): { branch: string; table: string } | null {
  const cleaned = value.trim().toLowerCase();
  const cut = cleaned.lastIndexOf('-');
  if (cut <= 0 || cut === cleaned.length - 1) return null;
  const branch = cleaned.slice(0, cut);
  const table = cleaned.slice(cut + 1);
  if (!branch || !table) return null;
  return { branch, table };
}


/**
 * A six-character code for a screen or a pickup page.
 *
 * Derived from the token it stands for, not stored: the same token always gives
 * the same code, and re-issuing the token (the "cut it off" action) changes the
 * code with it, so a shared short link dies with the token. The alphabet leaves
 * out the letters that read as each other on a printed sheet.
 */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function shortCode(token: string, length = 6): string {
  const digest = createHash('sha256').update(token).digest();
  let out = '';
  for (let index = 0; index < length; index += 1) {
    out += CODE_ALPHABET[digest[index]! % CODE_ALPHABET.length];
  }
  return out;
}

/** `/d/AB12CD` for a customer display token. */
export function displayPath(token: string): string {
  return `/d/${shortCode(token)}`;
}

/** `/p/AB12CD` for a branch pickup token. */
export function pickupPath(token: string): string {
  return `/p/${shortCode(token)}`;
}
