import type { ReactNode } from 'react';
import { Logo } from '@/components/logo';
import { Nav } from '@/components/nav';
import { signOut } from '@/lib/actions';

export default function PanelLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen md:flex">
      <aside className="flex flex-col gap-6 bg-forest px-4 py-6 text-white md:sticky md:top-0 md:h-screen md:w-60 md:shrink-0">
        <div className="px-2">
          <Logo className="h-7 text-paper" />
          <p className="mt-2 text-xs text-white/60">Admin</p>
        </div>
        <Nav />
        <form action={signOut} className="mt-auto px-2">
          <button type="submit" className="text-sm text-white/70 hover:text-white">
            Sign out
          </button>
        </form>
      </aside>
      <main className="flex-1 px-5 py-8 md:px-10">{children}</main>
    </div>
  );
}
