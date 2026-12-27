import type { Metadata } from 'next';
import { Logo } from '@/components/logo';
import { SignInForm } from '@/components/sign-in-form';

export const metadata: Metadata = { title: 'Sign in' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ expired?: string }> }) {
  const { expired } = await searchParams;
  return (
    <main className="flex min-h-screen items-center justify-center bg-forest px-4">
      <div className="w-full max-w-sm rounded-2xl bg-paper p-8 shadow-xl">
        <Logo className="h-9 text-forest" />
        <h1 className="mt-6 text-2xl font-semibold">Admin sign in</h1>
        <p className="mt-1 text-sm text-slate">For the Scalivo team only.</p>
        {expired && <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-warn">Your session ended. Sign in again.</p>}
        <SignInForm />
      </div>
    </main>
  );
}
