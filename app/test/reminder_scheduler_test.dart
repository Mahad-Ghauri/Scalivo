import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:scalivo_owner/api/api_client.dart';
import 'package:scalivo_owner/api/models.dart';
import 'package:scalivo_owner/format.dart';
import 'package:scalivo_owner/notifications/device_notifications_card.dart';
import 'package:scalivo_owner/notifications/local_notifications.dart';
import 'package:scalivo_owner/notifications/reminder_coordinator.dart';
import 'package:scalivo_owner/notifications/reminder_scheduler.dart';
import 'package:scalivo_owner/notifications/reminder_settings.dart';
import 'package:scalivo_owner/push/push_service.dart';
import 'package:scalivo_owner/state/auth_controller.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:timezone/timezone.dart' as tz;

const _tz = 'Asia/Karachi';

/// 2026-12-08 09:00 in Karachi.
final _now = businessDate(DateTime(2026, 12, 8, 9), timezone: _tz);

DateTime _at(int day, int hour, [int minute = 0]) =>
    businessDate(DateTime(2026, 12, day, hour, minute), timezone: _tz);

int _seq = 0;
String _id() => (++_seq).toRadixString(16).padLeft(24, 'a');

CalendarEntry _entry(
  DateTime startsAt, {
  String status = 'confirmed',
  String? client = 'Zara',
  String service = 'Facial',
  String staff = 'Ayesha',
  int minutes = 30,
  String? id,
}) => CalendarEntry(
  id: id ?? _id(),
  staffId: 's1',
  staffName: staff,
  clientId: 'c1',
  clientName: client,
  clientPhone: null,
  serviceId: 'svc',
  serviceName: service,
  startsAt: startsAt,
  endsAt: startsAt.add(Duration(minutes: minutes)),
  durationMinutes: minutes,
  status: status,
  priceMinor: 0,
  source: 'whatsapp',
);

CalendarView _view(Map<String, List<CalendarEntry>> days) => CalendarView(
  timezone: _tz,
  staff: const [],
  days: [
    for (final e in days.entries) CalendarDay(date: e.key, entries: e.value, blocks: const []),
  ],
);

BusinessSummary _biz(String id, [String name = 'Glow Salon']) => BusinessSummary(
  id: id,
  name: name,
  category: 'salon',
  whatsappStatus: 'ready',
  whatsappIntent: null,
);

const _bizA = 'bbbbbbbbbbbbbbbbbbbbbbb1';
const _bizB = 'bbbbbbbbbbbbbbbbbbbbbbb2';

const _onlyAppointments = ReminderPrefs(morningList: false, endOfDay: false);

List<ScheduledReminder> _plan(Map<String, List<CalendarEntry>> days, {ReminderPrefs prefs = const ReminderPrefs()}) =>
    planReminders(calendars: [BusinessCalendar(_biz(_bizA), _view(days))], prefs: prefs, now: _now);

class FakeNotifications implements LocalNotifications {
  final scheduled = <int, ScheduledReminder>{};
  final cancelled = <int>[];
  final pushIds = <int>{7, 12345};
  bool exact = true;
  bool? lastExact;
  NotificationPermission status = NotificationPermission.denied;
  NotificationPermission answer = NotificationPermission.granted;
  int requests = 0;

  @override
  Future<void> schedule(ScheduledReminder reminder, {required bool exact}) async {
    lastExact = exact;
    scheduled[reminder.id] = reminder;
  }

  @override
  Future<void> cancel(int id) async {
    cancelled.add(id);
    scheduled.remove(id);
    pushIds.remove(id);
  }

  @override
  Future<List<int>> pendingIds() async => [...pushIds, ...scheduled.keys];

  @override
  Future<bool> canScheduleExact() async => exact;

  @override
  Future<void> requestExact() async => exact = true;

  @override
  Future<NotificationPermission> permission() async => status;

  @override
  Future<NotificationPermission> requestPermission() async {
    requests++;
    return status = answer;
  }
}

class CalendarApi extends ApiClient {
  CalendarApi(this.views);
  final Map<String, CalendarView> views;
  final calls = <(String, String, String)>[];
  bool fail = false;

  @override
  Future<CalendarView> calendar(
    String businessId, {
    required String from,
    required String to,
    String? staffId,
    bool includeCancelled = false,
  }) async {
    calls.add((businessId, from, to));
    if (fail) throw const ApiException(ApiErrorKind.network, 'No internet connection');
    return views[businessId]!;
  }
}

class NoPush extends PushService {
  @override
  Future<String?> token() async => null;
  @override
  Future<void> deleteToken() async {}
  @override
  Future<void> ensureChannels() async {}
  @override
  void onNotificationTap(void Function(String route) handler) {}
}

class TestAuth extends AuthController {
  TestAuth(ApiClient api) : super(api: api, push: NoPush());

  void signIn(List<BusinessSummary> businesses) {
    me = Me(name: 'Owner', email: 'o@example.test', businesses: businesses);
    status = AuthStatus.signedIn;
    notifyListeners();
  }

  void signOutNow() {
    me = null;
    status = AuthStatus.signedOut;
    notifyListeners();
  }
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('planReminders', () {
    test('reminds only bookings that will happen, never in the past', () {
      final plan = _plan({
        '2026-12-08': [
          _entry(_at(8, 9, 10)), // fires at 8:55, already past
          _entry(_at(8, 11)),
          _entry(_at(8, 12), status: 'pending'),
          _entry(_at(8, 13), status: 'awaiting_deposit'),
          _entry(_at(8, 14), status: 'awaiting_approval'),
          _entry(_at(8, 15), status: 'cancelled'),
          _entry(_at(8, 16), status: 'completed'),
          _entry(_at(8, 17), status: 'no_show'),
        ],
      }, prefs: _onlyAppointments);
      expect(plan.map((r) => r.at.hour), [10, 11, 12, 13]);
      expect(plan.first.at, tz.TZDateTime.from(_at(8, 10, 45), businessLocation(_tz)));
    });

    test('stays inside 48 hours', () {
      final plan = _plan({
        '2026-12-09': [_entry(_at(9, 18))],
        '2026-12-10': [_entry(_at(10, 8, 30)), _entry(_at(10, 10))],
      }, prefs: _onlyAppointments);
      expect(plan.map((r) => r.at.day), [9, 10]);
      expect(plan.last.at.hour, 8);
    });

    test('says who, what, when and with whom; walk-ins have a name', () {
      final entry = _entry(_at(8, 16), client: 'Zara', service: 'Facial', staff: 'Ayesha');
      final walkIn = _entry(_at(8, 17), client: null);
      final plan = _plan({'2026-12-08': [entry, walkIn]}, prefs: _onlyAppointments);
      expect(plan[0].title, 'Zara · Facial in 15 min');
      expect(plan[0].body, '4:00 PM with Ayesha');
      expect(plan[1].title, startsWith('Walk-in · '));
      final route = Uri.parse(plan[0].payload);
      expect(route.path, '/appointment');
      expect(route.queryParameters, {
        'businessId': _bizA,
        'bookingId': entry.id,
        'at': entry.startsAt.toUtc().toIso8601String(),
      });
    });

    test('uses the chosen lead time', () {
      final plan = _plan({'2026-12-08': [_entry(_at(8, 16))]}, prefs: _onlyAppointments.copyWith(leadMinutes: 60));
      expect(plan.single.title, 'Zara · Facial in 1 hour');
      expect(plan.single.at.hour, 15);
    });

    test('ids are stable, in the local range, and distinct', () {
      final e = _entry(_at(8, 16), id: 'f' * 24);
      final a = _plan({'2026-12-08': [e]});
      final b = _plan({'2026-12-08': [e]});
      expect(a.map((r) => r.id), b.map((r) => r.id));
      for (final r in a) {
        expect(r.id, greaterThanOrEqualTo(kLocalNotificationIdBase));
        expect(r.id, lessThan(1 << 31));
      }
      expect(a.map((r) => r.id).toSet().length, a.length);
      expect(reminderId('appt:$_bizA:x'), isNot(reminderId('appt:$_bizB:x')));
    });

    test('caps at 60, nearest first, keeping the day lists', () {
      final many = [for (var i = 0; i < 80; i++) _entry(_at(9, 10).add(Duration(minutes: i * 5)))];
      final plan = _plan({'2026-12-09': many});
      expect(plan.length, maxScheduled);
      expect(plan.any((r) => r.title.startsWith('Today:')), isTrue);
      final appts = plan.where((r) => !r.title.startsWith('Today:')).toList();
      expect(appts.first.at, tz.TZDateTime.from(_at(9, 9, 45), businessLocation(_tz)));
      for (var i = 1; i < plan.length; i++) {
        expect(plan[i].at.isBefore(plan[i - 1].at), isFalse);
      }
    });

    test('morning list: count and first appointment, before the day starts', () {
      final first = _entry(_at(9, 10), client: 'Amna', service: 'Haircut');
      final plan = _plan({
        '2026-12-08': [_entry(_at(8, 12))], // today's 8:00 has passed
        '2026-12-09': [first, _entry(_at(9, 14)), _entry(_at(9, 15), status: 'cancelled')],
      }, prefs: const ReminderPrefs(appointments: false, endOfDay: false));
      final morning = plan.single;
      expect(morning.title, 'Today: 2 appointments');
      expect(morning.body, 'First at 10:00 AM, Amna · Haircut');
      expect(morning.at, tz.TZDateTime(businessLocation(_tz), 2026, 12, 9, 8));
      expect(Uri.parse(morning.payload).queryParameters['bookingId'], first.id);
    });

    test('no morning list on an empty day, or when it would land after the first appointment', () {
      final plan = _plan({
        '2026-12-09': [_entry(_at(9, 7, 30))],
        '2026-12-10': [_entry(_at(10, 15), status: 'cancelled')],
      }, prefs: const ReminderPrefs(appointments: false, endOfDay: false));
      expect(plan, isEmpty);
    });

    test('end of day: counts today’s visits still open at 9 PM', () {
      final firstOpen = _entry(_at(8, 10));
      final plan = _plan({
        '2026-12-08': [
          firstOpen,
          _entry(_at(8, 12), status: 'pending'),
          _entry(_at(8, 13), status: 'completed'),
          _entry(_at(8, 14), status: 'no_show'),
          _entry(_at(8, 20, 45), minutes: 30), // ends 21:15, after the nudge
        ],
        '2026-12-09': [_entry(_at(9, 10))],
      }, prefs: const ReminderPrefs(appointments: false, morningList: false));
      final eod = plan.single;
      expect(eod.title, "2 visits today aren't marked done");
      expect(eod.at, tz.TZDateTime(businessLocation(_tz), 2026, 12, 8, 21));
      expect(Uri.parse(eod.payload).queryParameters['bookingId'], firstOpen.id);
    });

    test('names the business when the owner has more than one', () {
      final plan = planReminders(
        calendars: [
          BusinessCalendar(_biz(_bizA, 'Glow Salon'), _view({'2026-12-08': [_entry(_at(8, 16))]})),
          BusinessCalendar(_biz(_bizB, 'Iron Gym'), _view({'2026-12-08': [_entry(_at(8, 17))]})),
        ],
        prefs: _onlyAppointments,
        now: _now,
      );
      expect(plan.map((r) => r.body), ['Glow Salon · 4:00 PM with Ayesha', 'Iron Gym · 5:00 PM with Ayesha']);
      expect(Uri.parse(plan[1].payload).queryParameters['businessId'], _bizB);
    });

    test('everything off schedules nothing', () {
      final plan = _plan(
        {'2026-12-08': [_entry(_at(8, 16))]},
        prefs: const ReminderPrefs(appointments: false, morningList: false, endOfDay: false),
      );
      expect(plan, isEmpty);
    });
  });

  group('ReminderScheduler', () {
    late FakeNotifications notifications;
    late CalendarApi api;
    late ReminderScheduler scheduler;
    final me = Me(name: 'O', email: 'o@example.test', businesses: [_biz(_bizA)]);

    setUp(() {
      notifications = FakeNotifications();
      api = CalendarApi({_bizA: _view({'2026-12-08': [_entry(_at(8, 16))]})});
      scheduler = ReminderScheduler(api: api, notifications: notifications, clock: () => _now);
    });

    test('fetches today plus two days and schedules exactly', () async {
      final plan = await scheduler.sync(me: me, prefs: _onlyAppointments);
      expect(api.calls.single, (_bizA, '2026-12-08', '2026-12-10'));
      expect(notifications.scheduled.values, plan);
      expect(notifications.lastExact, isTrue);
    });

    test('falls back to inexact timing without the exact-alarm permission', () async {
      notifications.exact = false;
      await scheduler.sync(me: me, prefs: _onlyAppointments);
      expect(notifications.lastExact, isFalse);
    });

    test('a resync replaces ours and never touches push notifications', () async {
      await scheduler.sync(me: me, prefs: _onlyAppointments);
      final old = notifications.scheduled.keys.single;
      api.views[_bizA] = _view({'2026-12-08': [_entry(_at(8, 18))]});
      await scheduler.sync(me: me, prefs: _onlyAppointments);
      expect(notifications.cancelled, contains(old));
      expect(notifications.scheduled.values.single.at.hour, 17);
      expect(notifications.pushIds, {7, 12345});
    });

    test('a failed fetch keeps what is scheduled', () async {
      await scheduler.sync(me: me, prefs: _onlyAppointments);
      api.fail = true;
      expect(await scheduler.sync(me: me, prefs: _onlyAppointments), isEmpty);
      expect(notifications.scheduled, hasLength(1));
    });

    test('all off cancels everything of ours', () async {
      await scheduler.sync(me: me, prefs: _onlyAppointments);
      await scheduler.sync(me: me, prefs: const ReminderPrefs(appointments: false, morningList: false, endOfDay: false));
      expect(notifications.scheduled, isEmpty);
    });
  });

  group('ReminderSettings', () {
    test('defaults, then saves and reloads', () async {
      SharedPreferences.setMockInitialValues({});
      final settings = ReminderSettings();
      await settings.load();
      expect(settings.value, const ReminderPrefs());
      await settings.update(settings.value.copyWith(leadMinutes: 30, morningMinutes: 7 * 60 + 30, endOfDay: false));

      final again = ReminderSettings();
      await again.load();
      expect(again.value.leadMinutes, 30);
      expect(again.value.morningMinutes, 450);
      expect(again.value.endOfDay, isFalse);
    });

    test('ignores values it does not offer', () async {
      SharedPreferences.setMockInitialValues({'scalivo.reminders.leadMinutes': 7, 'scalivo.reminders.morningMinutes': 99999});
      final settings = ReminderSettings();
      await settings.load();
      expect(settings.value.leadMinutes, 15);
      expect(settings.value.morningMinutes, 480);
    });
  });

  group('ReminderCoordinator', () {
    late FakeNotifications notifications;
    late CalendarApi api;
    late TestAuth auth;
    late StreamController<Map<String, String>> pushes;
    ReminderCoordinator? coordinator;

    setUp(() {
      SharedPreferences.setMockInitialValues({});
      notifications = FakeNotifications();
      // Far enough ahead that "now" in the test never passes it.
      final soon = DateTime.now().add(const Duration(hours: 3));
      final day = isoDate(businessTime(soon, timezone: _tz));
      api = CalendarApi({_bizA: _view({day: [_entry(businessTime(soon, timezone: _tz))]})});
      auth = TestAuth(api);
      pushes = StreamController<Map<String, String>>.broadcast();
    });

    tearDown(() {
      coordinator?.dispose();
      pushes.close();
    });

    ReminderCoordinator attach({bool persisted = true}) => coordinator = ReminderCoordinator.attach(
      auth: auth,
      api: api,
      pushEvents: pushes.stream,
      notifications: notifications,
      settings: ReminderSettings(),
      sessionPersisted: () async => persisted,
      debounce: const Duration(milliseconds: 10),
    );

    test('schedules on sign-in and clears on sign-out', () async {
      attach();
      auth.signIn([_biz(_bizA)]);
      await Future<void>.delayed(const Duration(milliseconds: 100));
      expect(notifications.scheduled, isNotEmpty);

      auth.signOutNow();
      await Future<void>.delayed(const Duration(milliseconds: 50));
      expect(notifications.scheduled, isEmpty);
    });

    test('a booking push or an in-app change reschedules', () async {
      attach();
      auth.signIn([_biz(_bizA)]);
      await Future<void>.delayed(const Duration(milliseconds: 100));
      final calls = api.calls.length;

      pushes.add({'kind': 'booking.cancelled'});
      await Future<void>.delayed(const Duration(milliseconds: 100));
      expect(api.calls.length, calls + 1);

      pushes.add({'kind': 'account.trial_ending'});
      ReminderCoordinator.bookingsChanged();
      await Future<void>.delayed(const Duration(milliseconds: 100));
      expect(api.calls.length, calls + 2);
    });

    test('nothing is scheduled when "Remember me" was off', () async {
      attach(persisted: false);
      auth.signIn([_biz(_bizA)]);
      await Future<void>.delayed(const Duration(milliseconds: 100));
      expect(api.calls, isEmpty);
      expect(notifications.scheduled, isEmpty);
    });
  });

  group('settings card', () {
    Future<(FakeNotifications, ReminderSettings)> pump(WidgetTester tester) async {
      SharedPreferences.setMockInitialValues({});
      final notifications = FakeNotifications();
      final settings = ReminderSettings();
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: DeviceNotificationsCard(settings: settings, notifications: notifications),
          ),
        ),
      ));
      await tester.pumpAndSettle();
      return (notifications, settings);
    }

    testWidgets('shows the permission and turns notifications on', (tester) async {
      final (notifications, _) = await pump(tester);
      expect(find.text('Notifications on this phone'), findsOneWidget);
      expect(find.text('Notifications: Off'), findsOneWidget);
      await tester.tap(find.text('Turn on'));
      await tester.pumpAndSettle();
      expect(notifications.requests, 1);
      expect(find.text('Notifications: On'), findsOneWidget);
    });

    testWidgets('explains where to turn them on after a refusal', (tester) async {
      final (notifications, _) = await pump(tester);
      notifications.answer = NotificationPermission.denied;
      await tester.tap(find.text('Turn on'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Settings › Apps › Scalivo'), findsOneWidget);
      expect(find.text('Turn on'), findsNothing);
    });

    testWidgets('offers exact timing only when it is missing', (tester) async {
      SharedPreferences.setMockInitialValues({});
      final notifications = FakeNotifications()
        ..status = NotificationPermission.granted
        ..exact = false;
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: DeviceNotificationsCard(settings: ReminderSettings(), notifications: notifications),
          ),
        ),
      ));
      await tester.pumpAndSettle();
      expect(find.textContaining('Alarms & reminders'), findsOneWidget);
      await tester.tap(find.text('Allow'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Alarms & reminders'), findsNothing);
    });

    testWidgets('toggles and lead time save to the device', (tester) async {
      final (_, settings) = await pump(tester);
      expect(find.text('15 minutes before'), findsOneWidget);
      await tester.tap(find.text('30 minutes before'));
      await tester.pumpAndSettle();
      expect(settings.value.leadMinutes, 30);

      await tester.tap(find.byType(Switch).first);
      await tester.pumpAndSettle();
      expect(settings.value.appointments, isFalse);
      expect(find.text('30 minutes before'), findsNothing);
    });
  });
}
