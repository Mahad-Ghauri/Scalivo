'use client';

export default function PanelError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="mx-auto max-w-md py-24 text-center">
      <h1 className="text-xl font-semibold">Something went wrong</h1>
      <p className="mt-2 text-sm text-slate">The admin API did not answer as expected. Check that the backend is running.</p>
      <button type="button" onClick={reset} className="mt-6 rounded-lg bg-forest px-4 py-2 text-sm font-semibold text-white">
        Try again
      </button>
    </div>
  );
}
