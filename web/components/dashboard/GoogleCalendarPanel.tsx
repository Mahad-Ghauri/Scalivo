'use client';

import { useState, useTransition } from 'react';
import {
  connectGoogleCalendarAction,
  disconnectGoogleCalendarAction,
  getGoogleCalendarAction,
  saveGoogleMappingAction,
  syncGoogleCalendarAction,
  type GoogleCalendarStatus,
} from '@/lib/actions/google-calendar';

/** Select value for "this calendar is not used". */
const NONE = '';
/** Select value for "busy here blocks everyone". */
const WHOLE_BUSINESS = '__business__';

/**
 * Two-way Google Calendar sync (backend/src/google). Busy time in a linked
 * Google calendar blocks that person in Scalivo; Scalivo appointments appear in
 * their Google calendar. The one-way iCal link in "Export & calendar" still
 * works alongside it.
 */
export function GoogleCalendarPanel({
  businessId,
  initial,
}: {
  businessId: string;
  initial: GoogleCalendarStatus | null;
}) {
  const [status, setStatus] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const connection = status?.connection ?? null;

  /** calendarId → select value. */
  const [assignments, setAssignments] = useState<Record<string, string>>(() => fromStatus(initial));
  const [includePhone, setIncludePhone] = useState(!!initial?.connection?.includePhone);

  function fromStatus(s: GoogleCalendarStatus | null): Record<string, string> {
    const out: Record<string, string> = {};
    for (const c of s?.connection?.calendars ?? []) out[c.calendarId] = c.staffId ?? WHOLE_BUSINESS;
    return out;
  }

  async function reload() {
    const next = await getGoogleCalendarAction(businessId);
    setStatus(next);
    setAssignments(fromStatus(next));
    setIncludePhone(!!next?.connection?.includePhone);
  }

  function connect() {
    setError(null);
    start(async () => {
      const res = await connectGoogleCalendarAction(businessId);
      if (!res.ok) return setError(res.error);
      window.location.assign(res.url);
    });
  }

  function save() {
    setError(null);
    setNotice(null);
    const calendars = Object.entries(assignments)
      .filter(([, value]) => value !== NONE)
      .map(([calendarId, value]) => ({ calendarId, staffId: value === WHOLE_BUSINESS ? null : value }));
    start(async () => {
      const res = await saveGoogleMappingAction(businessId, calendars, includePhone);
      if (!res.ok) return setError(res.error);
      setNotice('Saved. Syncing starts within a minute.');
      await reload();
    });
  }

  function syncNow() {
    setError(null);
    setNotice(null);
    start(async () => {
      const res = await syncGoogleCalendarAction(businessId);
      if (!res.ok) setError(res.error);
      else setNotice('Synced.');
      await reload();
    });
  }

  function disconnect() {
    if (
      !window.confirm(
        'Disconnect Google Calendar? Upcoming Scalivo appointments are removed from Google, and Google busy times stop blocking bookings.',
      )
    )
      return;
    setError(null);
    start(async () => {
      const res = await disconnectGoogleCalendarAction(businessId);
      if (!res.ok) return setError(res.error);
      setNotice(null);
      await reload();
    });
  }

  // A value already chosen for another calendar can't be chosen again: one calendar per person.
  const taken = (calendarId: string) =>
    new Set(Object.entries(assignments).filter(([id, v]) => id !== calendarId && v !== NONE).map(([, v]) => v));

  return (
    <section className="rounded-xl border border-line bg-white p-6 shadow-sm" aria-labelledby="google-calendar-heading">
      <h2 id="google-calendar-heading" className="text-[16px] font-semibold text-ink">
        Google Calendar sync
      </h2>
      <p className="mt-0.5 text-[14px] text-muted">
        Busy times in Google Calendar stop customers booking that person, and Scalivo appointments
        show up in Google. Existing appointments are never cancelled — you&apos;re told about clashes
        instead.
      </p>

      {!status ? (
        <p className="mt-4 text-sm text-red-700">Could not load Google Calendar settings. Refresh to try again.</p>
      ) : !status.configured ? (
        <p className="mt-4 text-[13px] text-muted">Google Calendar sync is not available on this server yet.</p>
      ) : !connection ? (
        <button
          type="button"
          onClick={connect}
          disabled={pending}
          className="mt-4 rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white hover:bg-ink/90 disabled:opacity-60"
        >
          {pending ? 'Opening Google…' : 'Connect Google Calendar'}
        </button>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
            <span className="font-medium text-ink">{connection.accountEmail ?? 'Google account'}</span>
            {connection.status === 'reconnect' ? (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-900">Needs reconnecting</span>
            ) : connection.lastSyncOk === false ? (
              <span className="rounded-full bg-red-50 px-2 py-0.5 text-red-700">Sync problem</span>
            ) : (
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-emerald-800">Connected</span>
            )}
            <span className="text-muted">
              {connection.lastSyncAt ? `Last synced ${new Date(connection.lastSyncAt).toLocaleString()}` : 'Not synced yet'}
            </span>
          </div>
          {connection.lastError && <p className="text-[13px] text-amber-900">{connection.lastError}</p>}

          {connection.status === 'reconnect' ? (
            <button
              type="button"
              onClick={connect}
              disabled={pending}
              className="rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              Reconnect Google Calendar
            </button>
          ) : status.available ? (
            <div>
              <h3 className="text-[14px] font-semibold text-ink">Which calendar is whose?</h3>
              <p className="mt-1 text-[13px] text-muted">
                Appointments go to each person&apos;s calendar, or to the whole-business one if they
                have none. Read-only calendars can block time but can&apos;t receive appointments.
              </p>
              <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
                {status.available.map((calendar) => {
                  const used = taken(calendar.id);
                  return (
                    <li key={calendar.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                      <span className="min-w-0 text-[14px] text-ink">
                        {calendar.summary}
                        {calendar.primary && <span className="ml-1 text-xs text-muted">(main)</span>}
                        {!calendar.writable && <span className="ml-1 text-xs text-muted">(read only)</span>}
                      </span>
                      <select
                        aria-label={`Use ${calendar.summary} for`}
                        value={assignments[calendar.id] ?? NONE}
                        onChange={(e) => setAssignments({ ...assignments, [calendar.id]: e.target.value })}
                        className="rounded-md border border-line px-2 py-1 text-sm"
                      >
                        <option value={NONE}>Not used</option>
                        <option value={WHOLE_BUSINESS} disabled={used.has(WHOLE_BUSINESS)}>
                          Whole business
                        </option>
                        {status.staff.map((s) => (
                          <option key={s.id} value={s.id} disabled={used.has(s.id)}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </li>
                  );
                })}
              </ul>
              <label className="mt-3 flex items-center gap-2 text-[13px] text-ink">
                <input
                  type="checkbox"
                  checked={includePhone}
                  onChange={(e) => setIncludePhone(e.target.checked)}
                  className="rounded text-brand focus:ring-brand"
                />
                Include the customer&apos;s phone number in Google events
              </label>
            </div>
          ) : (
            <p className="text-[13px] text-amber-900">{status.availableError}</p>
          )}

          <div className="flex flex-wrap gap-3">
            {connection.status === 'active' && status.available && (
              <button
                type="button"
                onClick={save}
                disabled={pending}
                className="rounded-full bg-ink px-4 py-2 text-sm font-semibold text-white hover:bg-ink/90 disabled:opacity-60"
              >
                Save
              </button>
            )}
            {connection.status === 'active' && (
              <button
                type="button"
                onClick={syncNow}
                disabled={pending}
                className="rounded-full border border-line px-4 py-2 text-sm font-semibold text-ink hover:bg-surface disabled:opacity-60"
              >
                Sync now
              </button>
            )}
            <button
              type="button"
              onClick={disconnect}
              disabled={pending}
              className="rounded-full px-3 py-2 text-sm text-muted hover:text-red-700 disabled:opacity-60"
            >
              Disconnect
            </button>
          </div>
        </div>
      )}
      {notice && <p className="mt-2 text-sm text-emerald-800">{notice}</p>}
      {error && <p className="mt-2 text-sm text-red-700">{error}</p>}
    </section>
  );
}
