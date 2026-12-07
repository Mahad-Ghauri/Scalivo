import 'package:flutter/foundation.dart';
import 'package:timezone/timezone.dart' as tz;

import '../api/api_client.dart';
import '../api/models.dart';
import '../format.dart';
import '../push/push_service.dart' show kLocalNotificationIdBase;
import 'local_notifications.dart';
import 'reminder_settings.dart';

/// Notifications this phone schedules for itself from the owner's calendar
/// (docs/NOTIFICATIONS_PLAN.md §5): a reminder before each appointment, the
/// morning list, and an end-of-day nudge about visits not marked done.
///
/// Every sync starts from scratch: cancel all of ours, schedule what the
/// calendar says now. Simpler than diffing, and a cancelled or moved booking
/// can never leave a stale reminder behind.

/// Bookings that will still happen. Cancelled, completed and no-show never remind.
const _upcoming = {'confirmed', 'pending', 'awaiting_deposit', 'awaiting_approval'};

/// Visits the end-of-day nudge counts: they happened, and nobody said how it went.
const _unmarked = {'confirmed', 'pending'};

const horizon = Duration(hours: 48);

/// iOS keeps 64 pending notifications per app; a few are left for everything else.
const maxScheduled = 60;

/// One business's calendar, as fetched for scheduling.
@immutable
class BusinessCalendar {
  const BusinessCalendar(this.business, this.view);
  final BusinessSummary business;
  final CalendarView view;
}

/// A stable id in our range: the same booking always gets the same id.
int reminderId(String key) {
  // FNV-1a, 32-bit. `String.hashCode` is not stable across runs.
  var hash = 0x811c9dc5;
  for (final unit in key.codeUnits) {
    hash ^= unit;
    hash = (hash * 0x01000193) & 0xffffffff;
  }
  return kLocalNotificationIdBase + (hash & ((1 << 29) - 1));
}

/// The route a tap opens: that booking, on its day, in its business.
String appointmentRoute(String businessId, CalendarEntry entry) => Uri(
  path: '/appointment',
  queryParameters: {
    'businessId': businessId,
    'bookingId': entry.id,
    'at': entry.startsAt.toUtc().toIso8601String(),
  },
).toString();

String _clientName(CalendarEntry e) {
  final name = e.clientName?.trim();
  return name == null || name.isEmpty ? 'Walk-in' : name;
}

String _inLabel(int minutes) => switch (minutes) {
  60 => 'in 1 hour',
  > 60 when minutes % 60 == 0 => 'in ${minutes ~/ 60} hours',
  _ => 'in $minutes min',
};

String _plural(int n, String one, String many) => '$n ${n == 1 ? one : many}';

/// What should be scheduled right now. Pure, so it is tested directly.
List<ScheduledReminder> planReminders({
  required List<BusinessCalendar> calendars,
  required ReminderPrefs prefs,
  required DateTime now,
}) {
  final multi = calendars.length > 1;
  final digests = <ScheduledReminder>[];
  final appointments = <ScheduledReminder>[];
  final until = now.add(horizon);

  for (final cal in calendars) {
    final business = cal.business;
    final location = businessLocation(cal.view.timezone);
    final prefix = multi ? '${business.name} · ' : '';
    final today = isoDate(tz.TZDateTime.from(now, location));

    for (final day in cal.view.days) {
      final entries = day.entries.where((e) => _upcoming.contains(e.status)).toList()
        ..sort((a, b) => a.startsAt.compareTo(b.startsAt));
      final date = parseIsoDate(day.date);

      if (prefs.appointments) {
        for (final e in entries) {
          final fireAt = tz.TZDateTime.from(e.startsAt, location).subtract(Duration(minutes: prefs.leadMinutes));
          if (!fireAt.isAfter(now) || e.startsAt.isAfter(until)) continue;
          appointments.add(ScheduledReminder(
            id: reminderId('appt:${business.id}:${e.id}'),
            at: fireAt,
            title: '${_clientName(e)} · ${e.serviceName} ${_inLabel(prefs.leadMinutes)}',
            body: '$prefix${hhmm(e.startsAt)} with ${e.staffName}',
            payload: appointmentRoute(business.id, e),
          ));
        }
      }

      if (prefs.morningList && entries.isNotEmpty) {
        final at = tz.TZDateTime(location, date.year, date.month, date.day, prefs.morningMinutes ~/ 60, prefs.morningMinutes % 60);
        // Only while the list is still ahead of the first appointment; a list
        // that arrives after the day started is noise.
        if (at.isAfter(now) && at.isBefore(until) && at.isBefore(entries.first.startsAt)) {
          digests.add(ScheduledReminder(
            id: reminderId('morning:${business.id}:${day.date}'),
            at: at,
            title: '${prefix}Today: ${_plural(entries.length, 'appointment', 'appointments')}',
            body: 'First at ${hhmm(entries.first.startsAt)}, ${_clientName(entries.first)} · ${entries.first.serviceName}',
            payload: appointmentRoute(business.id, entries.first),
          ));
        }
      }

      if (prefs.endOfDay && day.date == today) {
        final at = tz.TZDateTime(location, date.year, date.month, date.day, ReminderPrefs.endOfDayMinutes ~/ 60, ReminderPrefs.endOfDayMinutes % 60);
        final unmarked = day.entries
            .where((e) => _unmarked.contains(e.status) && !e.endsAt.isAfter(at))
            .toList()
          ..sort((a, b) => a.startsAt.compareTo(b.startsAt));
        if (at.isAfter(now) && unmarked.isNotEmpty) {
          final n = unmarked.length;
          digests.add(ScheduledReminder(
            id: reminderId('eod:${business.id}:${day.date}'),
            at: at,
            title: "$prefix${_plural(n, 'visit', 'visits')} today ${n == 1 ? "isn't" : "aren't"} marked done",
            body: 'Mark them completed or no-show so follow-ups and reports stay right.',
            payload: appointmentRoute(business.id, unmarked.first),
          ));
        }
      }
    }
  }

  int byTime(ScheduledReminder a, ScheduledReminder b) => a.at.compareTo(b.at);
  digests.sort(byTime);
  appointments.sort(byTime);
  final plan = [...digests, ...appointments].take(maxScheduled).toList()..sort(byTime);
  return plan;
}

/// Fetches the calendars and replaces what is scheduled.
class ReminderScheduler {
  ReminderScheduler({required this.api, required this.notifications, DateTime Function()? clock})
    : _clock = clock ?? DateTime.now;

  final ApiClient api;
  final LocalNotifications notifications;
  final DateTime Function() _clock;

  /// Replaces every scheduled reminder with what [me]'s calendars say now.
  ///
  /// Returns what was scheduled. If any calendar cannot be fetched nothing is
  /// changed: yesterday's reminders are better than none.
  Future<List<ScheduledReminder>> sync({required Me me, required ReminderPrefs prefs}) async {
    if (kIsWeb) return const [];
    if (!prefs.anyOn || me.businesses.isEmpty) {
      await cancelAll();
      return const [];
    }

    final now = _clock();
    final calendars = <BusinessCalendar>[];
    try {
      for (final business in me.businesses) {
        final today = tz.TZDateTime.from(now, businessLocation(business.timezone));
        final last = today.add(const Duration(days: 2));
        calendars.add(BusinessCalendar(
          business,
          await api.calendar(business.id, from: isoDate(today), to: isoDate(last)),
        ));
      }
    } on ApiException catch (err) {
      debugPrint('[reminders] calendar fetch failed, keeping what is scheduled: ${err.kind}');
      return const [];
    }

    final plan = planReminders(calendars: calendars, prefs: prefs, now: now);
    await cancelAll();
    final exact = await _guard(notifications.canScheduleExact, false);
    for (final reminder in plan) {
      await _guard(() => notifications.schedule(reminder, exact: exact), null);
    }
    return plan;
  }

  /// Cancels every notification this phone scheduled for itself, and nothing else.
  Future<void> cancelAll() async {
    if (kIsWeb) return;
    final ids = await _guard(notifications.pendingIds, const <int>[]);
    for (final id in ids.where((id) => id >= kLocalNotificationIdBase)) {
      await _guard(() => notifications.cancel(id), null);
    }
  }

  static Future<T> _guard<T>(Future<T> Function() call, T fallback) async {
    try {
      return await call();
    } catch (err) {
      debugPrint('[reminders] notification call failed: $err');
      return fallback;
    }
  }
}
