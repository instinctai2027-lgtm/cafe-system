import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { requirePageActor } from '@/server/auth/page';
import { hasPermission, type Permission, type RoleCode } from '@/server/auth/permissions';

export const dynamic = 'force-dynamic';

/**
 * Where a person lands.
 *
 * The old check asked for `order:create` first, and every role that works the
 * floor or the counter has it - so the owner, the manager and the cashier were
 * all dropped on the waiter screen. The landing is now the screen each role
 * actually spends the day in, and the permission is checked after the choice,
 * not instead of it.
 */
const ROLE_LANDING: Record<RoleCode, string> = {
  SUPER_ADMIN: '/admin',
  OWNER: '/admin/dashboard',
  BRANCH_MANAGER: '/admin/dashboard',
  CASHIER: '/cashier',
  WAITER: '/waiter',
  BARISTA: '/kitchen',
};

/** Strongest first: somebody with two roles gets the one that sees more. */
const ROLE_PRIORITY: RoleCode[] = ['SUPER_ADMIN', 'OWNER', 'BRANCH_MANAGER', 'CASHIER', 'WAITER', 'BARISTA'];

/** Every screen a landing may point at, with the permission it needs. */
const PAGE_PERMISSIONS: { href: string; permission: Permission }[] = [
  { href: '/admin/dashboard', permission: 'report:read' },
  { href: '/cashier', permission: 'order:pay' },
  { href: '/waiter', permission: 'order:serve' },
  { href: '/kitchen', permission: 'kitchen:read' },
  { href: '/admin', permission: 'menu:manage' },
  { href: '/reports', permission: 'report:read' },
  { href: '/admin/orders', permission: 'order:read' },
];

export default async function HomePage() {
  const actor = await requirePageActor();

  const allowed = (href: string) => {
    const entry = PAGE_PERMISSIONS.find((page) => page.href === href);
    return entry ? hasPermission(actor, entry.permission) : false;
  };

  // Where they were last, if they are still allowed to be there.
  const last = (await cookies()).get('cafe_last')?.value;
  if (last && last !== '/' && allowed(last)) redirect(last);

  const role = ROLE_PRIORITY.find((code) => actor.roles.some((entry) => entry.code === code));
  if (role) {
    const landing = ROLE_LANDING[role];
    if (allowed(landing)) redirect(landing);
  }

  const firstAllowed = PAGE_PERMISSIONS.find((page) => hasPermission(actor, page.permission));
  if (firstAllowed) redirect(firstAllowed.href);

  // Signed in, but nothing to open. Saying so ends the turn; redirecting to the
  // login page would bounce straight back here and loop.
  return (
    <main className="mx-auto max-w-md px-4 py-16 text-center text-sm text-neutral-600">
      <p className="font-medium text-neutral-900">{actor.fullName}</p>
      <p className="mt-1">This account has no screens yet. Ask the owner to give it a role.</p>
    </main>
  );
}
