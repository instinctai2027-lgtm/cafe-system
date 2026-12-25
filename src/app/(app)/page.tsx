import { redirect } from 'next/navigation';
import { requirePageActor } from '@/server/auth/page';
import { hasPermission } from '@/server/auth/permissions';

export const dynamic = 'force-dynamic';

/** Land each person on the screen their role actually uses. */
export default async function HomePage() {
  const actor = await requirePageActor();
  if (hasPermission(actor, 'order:create')) redirect('/waiter');
  if (hasPermission(actor, 'kitchen:read')) redirect('/kitchen');
  if (hasPermission(actor, 'order:pay')) redirect('/cashier');
  if (hasPermission(actor, 'menu:manage')) redirect('/admin');
  redirect('/login');
}
