'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

export interface NavItem {
  readonly href: string;
  readonly label: string;
}

export interface NavGroup {
  readonly key: string;
  readonly label: string;
  readonly items: NavItem[];
}

/**
 * The top navigation.
 *
 * Eighteen screens do not fit in a row of links: they wrapped onto three lines,
 * in the order somebody happened to add them, and the row grew and shrank as the
 * window did. They are grouped by what a person is doing instead - serving,
 * running the menu and the stock, the money, the numbers, the setup - so the row
 * stays one row and each screen is two clicks away at most.
 *
 * A group holding one screen is a plain link: a menu that opens onto one item is
 * a step for nothing.
 */
export function AppNav({ groups }: { groups: NavGroup[] }) {
  const pathname = usePathname();
  const [open, setOpen] = useState<string | null>(null);
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOpen(null);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (bar.current && !bar.current.contains(event.target as Node)) setOpen(null);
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
    <div ref={bar} className="flex min-w-0 flex-1 items-center gap-0.5">
      {groups.map((group) => {
        const current = group.items.find((item) => item.href === pathname);
        if (group.items.length === 1) {
          const only = group.items[0];
          return (
            <Link
              key={group.key}
              href={only.href}
              className={`shrink-0 rounded-lg px-2.5 py-1.5 text-[13px] font-medium ${
                current ? 'bg-neutral-900 text-white' : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900'
              }`}
            >
              {only.label}
            </Link>
          );
        }
        const expanded = open === group.key;
        return (
          <div key={group.key} className="relative shrink-0">
            <button
              type="button"
              onClick={() => setOpen(expanded ? null : group.key)}
              aria-expanded={expanded}
              data-nav-group={group.key}
              className={`flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[13px] font-medium ${
                current
                  ? 'bg-neutral-900 text-white'
                  : expanded
                    ? 'bg-neutral-100 text-neutral-900'
                    : 'text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900'
              }`}
            >
              {group.label}
              <svg
                viewBox="0 0 12 12"
                aria-hidden
                className={`size-2.5 transition-transform ${expanded ? 'rotate-180' : ''}`}
              >
                <path d="M2 4.5 6 8.5 10 4.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
              </svg>
            </button>
            {expanded ? (
              <div className="absolute start-0 top-full z-30 mt-1 min-w-52 rounded-xl border border-neutral-200 bg-white p-1 shadow-lg shadow-neutral-900/5">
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
