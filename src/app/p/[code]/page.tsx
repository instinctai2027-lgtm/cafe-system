import { redirect } from 'next/navigation';
import { and, eq } from 'drizzle-orm';

import { getDb } from '@/db';
import { branches } from '@/db/schema';
import { shortCode } from '@/lib/short-link';

export const dynamic = 'force-dynamic';

/**
 * The short address of a branch's pickup screen: `/p/AB12CD`.
 *
 * Derived from the branch's pickup token, like the display address, so rotating
 * the token retires the short link with it. The long address keeps working.
 */
export default async function ShortPickupPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const wanted = decodeURIComponent(code).trim().toUpperCase();

  const rows = await getDb()
    .select({ kioskToken: branches.kioskToken })
    .from(branches)
    .where(and(eq(branches.isActive, true)));

  const matches = rows.filter((row) => row.kioskToken && shortCode(row.kioskToken) === wanted);
  if (matches.length === 1 && matches[0]!.kioskToken) redirect(`/pickup/${matches[0]!.kioskToken}`);
  redirect('/');
}
