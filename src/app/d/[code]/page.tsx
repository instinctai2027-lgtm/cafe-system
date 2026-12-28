import { redirect } from 'next/navigation';
import { isNotNull } from 'drizzle-orm';

import { getDb } from '@/db';
import { users } from '@/db/schema';
import { shortCode } from '@/lib/short-link';

export const dynamic = 'force-dynamic';

/**
 * The short address of a customer display: `/d/AB12CD`.
 *
 * The code is derived from the screen's token rather than stored, so the address
 * is stable while the token is and dies with it when the token is re-issued -
 * which is exactly what "cut that screen off" means. The long address keeps
 * working, so a screen opened before this existed does not have to be reloaded.
 */
export default async function ShortDisplayPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const wanted = decodeURIComponent(code).trim().toUpperCase();

  const rows = await getDb()
    .select({ displayToken: users.displayToken })
    .from(users)
    .where(isNotNull(users.displayToken));

  const matches = rows.filter((row) => row.displayToken && shortCode(row.displayToken) === wanted);
  // One match is the screen. Two means two tokens hash to the same six letters,
  // and guessing would open somebody else's counter on a wall, so we do not.
  if (matches.length === 1 && matches[0]!.displayToken) redirect(`/display/${matches[0]!.displayToken}`);
  redirect('/');
}
