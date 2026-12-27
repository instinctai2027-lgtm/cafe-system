'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { NavGroup } from './app-nav';

/**
 * The rail.
 *
 * The way a tablet till is read: a thin column of the places you go, each one
 * opening its screens beside it and closing again, so the page underneath never
 * moves and nothing is hidden behind a row of links that keeps growing. The
 * groups are the work, not the database tables behind it.
 */
const ICONS: Record<string, React.ReactNode> = {
  operations: (
    <path d="M4 5h16M6 5v9a6 6 0 0 0 12 0V5M9 19h6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  ),
  menu: (
    <path d="M5 4h11l3 3v13H5zM8 9h8M8 13h8M8 17h5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
  ),
  money: (
    <path d="M3 7h15a3 3 0 0 1 3 3v7H6a3 3 0 0 1-3-3zM3 7a3 3 0 0 1 3-3h11M16 12h2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  ),
  reports: (
    <path d="M4 19V5M4 19h16M8 16V10M12 16V7M16 16v-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  ),
  settings: (
    <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
  ),
};

export function AppRail({ groups }: { groups: NavGroup[] }) {
  const pathname = usePathname();
  const [open, setOpen] = useState<string | null>(null);
  const rail = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOpen(null);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (rail.current && !rail.current.contains(event.target as Node)) setOpen(null);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(null);
    }
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <div
      ref={rail}
      className="sticky top-0 z-20 hidden h-dvh w-[68px] shrink-0 flex-col items-center gap-1 border-e border-neutral-200 bg-white py-3 md:flex"
    >
      {groups.map((group) => {
        const active = group.items.some((item) => item.href === pathname);
        const expanded = open === group.key;
        return (
          <div key={group.key} className="relative w-full">
            <button
              type="button"
              onClick={() => setOpen(expanded ? null : group.key)}
              onMouseEnter={() => setOpen(group.key)}
              aria-expanded={expanded}
              data-nav-group={group.key}
              title={group.label}
              className={`flex w-full flex-col items-center gap-1 rounded-lg px-1 py-2 text-[10px] font-medium leading-tight transition ${
                active
                  ? 'bg-neutral-900 text-white'
                  : expanded
                    ? 'bg-neutral-100 text-neutral-900'
                    : 'text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900'
              }`}
            >
              <svg viewBox="0 0 24 24" aria-hidden className="size-5">
                {ICONS[group.key] ?? ICONS.settings}
              </svg>
              <span className="text-center">{group.label}</span>
            </button>

            {expanded ? (
              <div className="absolute top-0 start-full z-30 ms-1 w-56 rounded-xl border border-neutral-200 bg-white p-1 shadow-lg shadow-neutral-900/5">
                {group.items.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setOpen(null)}
                    className={`block rounded-lg px-2.5 py-1.5 text-[13px] ${
                      item.href === pathname
                        ? 'bg-neutral-100 font-medium text-neutral-900'
                        : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900'
                    }`}
                  >
                    {item.label}
                  </Link>
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
