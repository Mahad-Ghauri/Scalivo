'use client';

import { useState } from 'react';
import Link from 'next/link';
import { inboxGroup, inboxHref, inboxTag, inboxTime, type InboxNotification, type InboxPage } from '@/lib/inbox';
import {
  markNotificationsReadAction,
  olderNotificationsAction,
} from '@/app/(dashboard)/dashboard/[businessId]/notifications/actions';
import { INBOX_CHANGED } from './NotificationBell';

/** Tells the header bell the count changed, so it does not wait for its next poll. */
function announce(unread: number) {
  window.dispatchEvent(new CustomEvent(INBOX_CHANGED, { detail: unread }));
}

export function InboxList({
  businessId,
  timezone,
  initial,
  unreadOnly,
}: {
  businessId: string;
  timezone: string;
  initial: InboxPage;
  unreadOnly: boolean;
}) {
  const [items, setItems] = useState(initial.notifications);
  const [nextBefore, setNextBefore] = useState(initial.nextBefore);
  const [unread, setUnread] = useState(initial.unread);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  /** Optimistic: the dot goes at once and comes back if the server refuses. */
  function markRead(ids: string[] | 'all') {
    const target = ids === 'all' ? items.filter((n) => !n.read).map((n) => n.id) : ids;
    if (ids !== 'all' && target.length === 0) return;
    const marked = new Set(target);
    const previous = unread;
    setItems((rows) => rows.map((n) => (marked.has(n.id) ? { ...n, read: true } : n)));
    setUnread(ids === 'all' ? 0 : Math.max(0, unread - target.length));
    setError(null);
    void markNotificationsReadAction(businessId, ids).then((result) => {
      if (result.ok) {
        setUnread(result.unread);
        announce(result.unread);
        return;
      }
      setItems((rows) => rows.map((n) => (marked.has(n.id) ? { ...n, read: false } : n)));
      setUnread(previous);
      setError(result.error);
    });
  }

  async function loadMore() {
    if (!nextBefore || loadingMore) return;
    setLoadingMore(true);
    const page = await olderNotificationsAction(businessId, nextBefore, unreadOnly);
    setLoadingMore(false);
    if (!page) {
      setError('Could not load older notifications. Please try again.');
      return;
    }
    setItems((rows) => [...rows, ...page.notifications.filter((n) => !rows.some((r) => r.id === n.id))]);
    setNextBefore(page.nextBefore);
    setUnread(page.unread);
  }

  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-line bg-white px-6 py-12 text-center">
        <p className="text-[17px] font-semibold text-ink">{unreadOnly ? 'All caught up' : 'Nothing yet'}</p>
        <p className="mt-1 text-[15px] text-muted">
          {unreadOnly
            ? 'You have read every notification.'
            : 'New bookings, cancellations, reviews and WhatsApp alerts will show up here.'}
        </p>
      </div>
    );
  }

  const now = new Date();
  const groups = new Map<string, InboxNotification[]>();
  for (const n of items) {
    const group = inboxGroup(n.createdAt, timezone, now);
    groups.set(group, [...(groups.get(group) ?? []), n]);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[14px] text-muted">{unread === 0 ? 'No unread notifications' : `${unread} unread`}</p>
        {unread > 0 && (
          <button
            type="button"
            onClick={() => markRead('all')}
            className="text-[14px] font-semibold text-brand hover:underline"
          >
            Mark all read
          </button>
        )}
      </div>

      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-[14px] font-medium text-red-700">
          {error}
        </p>
      )}

      {[...groups.entries()].map(([group, rows]) => (
        <section key={group}>
          <h2 className="mb-2 text-[13px] font-semibold uppercase tracking-wide text-muted">{group}</h2>
          <ul className="space-y-2">
            {rows.map((n) => (
              <li key={n.id}>
                <Row
                  notification={n}
                  href={inboxHref(businessId, n)}
                  time={inboxTime(n.createdAt, timezone, inboxGroup(n.createdAt, timezone, now))}
                  onRead={() => markRead([n.id])}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}

      {nextBefore && (
        <div className="text-center">
          <button
            type="button"
            onClick={() => void loadMore()}
            disabled={loadingMore}
            className="inline-flex h-10 items-center rounded-full border border-line px-5 text-[14px] font-semibold text-ink hover:bg-surface disabled:opacity-60"
          >
            {loadingMore ? 'Loading…' : 'Show older'}
          </button>
        </div>
      )}
    </div>
  );
}

function Row({
  notification: n,
  href,
  time,
  onRead,
}: {
  notification: InboxNotification;
  href: string | null;
  time: string;
  onRead: () => void;
}) {
  const alarm = n.channel === 'scalivo.session_health' && n.kind !== 'session.restored';
  const body = (
    <div className="flex items-start gap-3">
      <span
        className={`mt-0.5 inline-flex shrink-0 rounded-full px-2.5 py-1 text-[12px] font-semibold ${
          alarm ? 'bg-red-50 text-red-700' : 'bg-surface text-ink'
        }`}
      >
        {inboxTag(n)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <p className={`text-[15px] text-ink ${n.read ? 'font-medium' : 'font-bold'}`}>{n.title}</p>
          <p className="shrink-0 text-[13px] text-muted">{time}</p>
        </div>
        <p className="mt-0.5 text-[14px] leading-relaxed text-muted">{n.body}</p>
      </div>
      {!n.read && <span aria-label="Unread" className="mt-2 h-2.5 w-2.5 shrink-0 rounded-full bg-brand" />}
    </div>
  );
  const className = `block w-full rounded-xl border p-4 text-left transition-colors ${
    n.read ? 'border-line bg-white hover:bg-surface' : 'border-brand/30 bg-brand/[0.03] hover:bg-brand/[0.06]'
  }`;

  if (href) {
    return (
      <Link href={href} onClick={onRead} className={className}>
        {body}
      </Link>
    );
  }
  return (
    <button type="button" onClick={onRead} className={className} disabled={n.read}>
      {body}
    </button>
  );
}
