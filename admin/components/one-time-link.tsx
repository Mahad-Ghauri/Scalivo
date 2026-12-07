'use client';

import { useState } from 'react';
import { dateTime } from '@/lib/format';

/**
 * A password link the API returns once. It is not stored anywhere the panel
 * can show it again, so it is copied from here or issued afresh.
 */
export function OneTimeLink({ link }: { link: { url: string; expiresAt: string } }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-2 rounded-lg border border-mustard/40 bg-amber-50 p-3 text-sm">
      <label className="block">
        <span className="sr-only">One-time link</span>
        <input readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} className="w-full rounded border border-line bg-white px-2 py-1 font-mono text-xs" />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void navigator.clipboard.writeText(link.url).then(() => setCopied(true))}
          className="rounded-lg border border-line bg-white px-3 py-1 text-xs font-semibold hover:bg-stone-50"
        >
          {copied ? 'Copied' : 'Copy link'}
        </button>
        <span className="text-xs text-slate">
          Works once, until {dateTime(new Date(link.expiresAt))}. Send it only to the owner’s verified WhatsApp number.
        </span>
      </div>
    </div>
  );
}
