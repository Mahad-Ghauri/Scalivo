'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export const NAV_ITEMS = [
  { href: '/', label: 'Overview' },
  { href: '/businesses', label: 'Businesses' },
  { href: '/payments', label: 'Payments' },
  { href: '/reviews', label: 'Reviews' },
  { href: '/review', label: 'Weekly review' },
  { href: '/audit', label: 'Audit log' },
] as const;

export function isActive(href: string, pathname: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

export function Nav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="flex flex-row flex-wrap gap-1 md:flex-col">
      {NAV_ITEMS.map((item) => {
        const active = isActive(item.href, pathname);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={`rounded-lg px-3 py-2 text-sm ${active ? 'bg-white/15 font-semibold' : 'text-white/80 hover:bg-white/10'}`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
