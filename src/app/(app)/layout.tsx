import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requirePageActor } from '@/server/auth/page';
import { getDb } from '@/db';
import { hasPermission, permissionsFor } from '@/server/auth/permissions';
import { SignOutButton } from '@/components/sign-out-button';
import { LanguageToggle } from '@/components/language-toggle';
import { getLocale } from '@/lib/i18n/server';
import { getBrandLogo } from '@/server/services/brand';
import { translate } from '@/lib/i18n/dictionary';
import { roleLabel } from '@/lib/i18n/roles';
import { HealthBanner } from '@/components/health-banner';
import { ManagerCalls } from '@/components/manager-calls';
import { AppNav, type NavGroup } from '@/components/app-nav';
import { AppRail } from '@/components/app-rail';
import { countOpenCalls } from '@/server/services/manager-calls';

export const dynamic = 'force-dynamic';

const NAV = [
  { href: '/waiter', key: 'nav.floor' as const, permission: 'order:serve' as const },
  { href: '/kitchen', key: 'nav.kitchen' as const, permission: 'kitchen:read' as const },
  { href: '/cashier', key: 'nav.cashier' as const, permission: 'order:pay' as const },
  { href: '/admin', key: 'nav.admin' as const, permission: 'menu:manage' as const },
  { href: '/admin/discount-codes', key: 'nav.codes' as const, permission: 'admin:manage' as const },
  { href: '/admin/dashboard', key: 'nav.dashboard' as const, permission: 'report:read' as const },
  { href: '/admin/orders', key: 'nav.orders' as const, permission: 'order:read' as const },
  { href: '/admin/inventory', key: 'nav.inventory' as const, permission: 'inventory:read' as const },
  { href: '/admin/stocktake', key: 'nav.stocktake' as const, permission: 'inventory:adjust' as const },
  { href: '/admin/recipes', key: 'nav.recipes' as const, permission: 'menu:manage' as const },
  { href: '/admin/waste', key: 'nav.waste' as const, permission: 'inventory:adjust' as const },
  { href: '/admin/expenses', key: 'nav.expenses' as const, permission: 'expense:read' as const },
  { href: '/admin/alerts', key: 'nav.alerts' as const, permission: 'report:read' as const },
  { href: '/admin/refunds', key: 'nav.refunds' as const, permission: 'order:refund' as const },
  { href: '/admin/shifts', key: 'nav.shifts' as const, permission: 'report:read' as const },
  { href: '/reports', key: 'nav.reports' as const, permission: 'report:read' as const },
  { href: '/admin/messaging', key: 'nav.messaging' as const, permission: 'admin:manage' as const },
  { href: '/admin/public-link', key: 'nav.publicLink' as const, permission: 'admin:manage' as const },
  { href: '/admin/database', key: 'nav.database' as const, permission: 'admin:manage' as const },
];

/**
 * The order a working day is read in: the floor first, then what it sells, then
 * the money it took, then the numbers, then the setup nobody touches daily.
 */
const NAV_GROUPS: { key: string; hrefs: string[] }[] = [
  { key: 'operations', hrefs: ['/waiter', '/kitchen', '/cashier'] },
  { key: 'menu', hrefs: ['/admin', '/admin/recipes', '/admin/inventory', '/admin/stocktake', '/admin/waste'] },
  { key: 'money', hrefs: ['/admin/shifts', '/admin/expenses', '/admin/refunds', '/admin/discount-codes'] },
  { key: 'reports', hrefs: ['/admin/dashboard', '/admin/orders', '/admin/alerts', '/reports'] },
  { key: 'settings', hrefs: ['/admin/messaging', '/admin/public-link', '/admin/database'] },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const actor = await requirePageActor();
  // An account whose password was chosen by somebody else stays on the
  // change-password screen until it sets its own.
  if (actor.mustChangePassword) redirect('/account/password');
  // A platform administrator belongs to no organisation, so the tenant screens
  // need to know which one they are working on before anything is loaded.
  if (actor.isPlatformAdmin && !actor.tenantId) redirect('/select-organization');
  const locale = await getLocale();
  const items = NAV.filter((item) => hasPermission(actor, item.permission));
  const navGroups: NavGroup[] = NAV_GROUPS.map((group) => ({
    key: group.key,
    label: translate(locale, `nav.group.${group.key}` as Parameters<typeof translate>[1]),
    items: group.hrefs
      .map((href) => items.find((item) => item.href === href))
      .filter((item): item is (typeof items)[number] => Boolean(item))
      .map((item) => ({ href: item.href, label: translate(locale, item.key) })),
  })).filter((group) => group.items.length > 0);
  const permissionCount = permissionsFor(actor.roles).size;
  // The call button needs a branch: a tenant-wide role uses the first branch it
  // covers, which is the one whose floor they are standing on.
  const callBranchId = actor.branchIds[0] ?? null;
  const openCalls = await countOpenCalls(getDb(), { actor });
  // One logo, read from the organisation: the header never carries its own copy.
  const logo = actor.tenantId ? await getBrandLogo(getDb(), actor.tenantId) : null;

  return (
    <div className="flex min-h-dvh">
      <AppRail groups={navGroups} />
      <div className="flex min-w-0 flex-1 flex-col">
      <header data-app-chrome className="sticky top-0 z-10 border-b border-neutral-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-x-4 px-4 py-2.5">
          <Link href="/" className="flex shrink-0 items-center gap-2 text-sm font-semibold tracking-tight">
            {logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src="/api/brand/logo" alt="" className="h-7 w-7 object-contain" />
            ) : null}
            {translate(locale, 'app.name')}
          </Link>
          <div className="md:hidden">
            <AppNav groups={navGroups} />
          </div>
          <div className="relative flex shrink-0 items-center gap-2 text-sm text-neutral-500">
            {callBranchId ? (
              <ManagerCalls
                branchId={callBranchId}
                canCall={hasPermission(actor, 'order:read', callBranchId) && !hasPermission(actor, 'admin:manage')}
                canAnswer={hasPermission(actor, 'admin:manage')}
                openCount={openCalls}
              />
            ) : null}
            <span className="hidden sm:inline">{actor.fullName}</span>
            <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs">
              {[...new Set(actor.roles.map((role) => role.code))].map((code) => roleLabel(code, locale)).join('، ') || '—'}
            </span>
            <LanguageToggle />
            <SignOutButton />
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        {hasPermission(actor, 'admin:manage') ? <HealthBanner /> : null}
        {children}
      </main>
      <footer className="border-t border-neutral-200 px-4 py-3 text-xs text-neutral-400">
        {permissionCount} {translate(locale, 'common.permissions')} · {translate(locale, 'common.sessionExpires')}{' '}
        {actor.expiresAt.toLocaleTimeString(locale === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB', {
          hour: '2-digit',
          minute: '2-digit',
        })}
      </footer>
      </div>
    </div>
  );
}
