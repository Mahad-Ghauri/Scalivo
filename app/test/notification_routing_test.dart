import 'package:flutter/material.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:scalivo_owner/api/api_client.dart';
import 'package:scalivo_owner/api/growth_models.dart';
import 'package:scalivo_owner/api/models.dart';
import 'package:scalivo_owner/main.dart';
import 'package:scalivo_owner/push/push_service.dart';
import 'package:scalivo_owner/screens/client_profile_screen.dart';
import 'package:scalivo_owner/screens/home_screen.dart';
import 'package:scalivo_owner/screens/reviews_screen.dart';
import 'package:scalivo_owner/state/home_navigation.dart';

import 'briefings_test.dart' show BriefingApi, FakeAuth, FakePush;

const bookingId = '65b000000000000000000001';
const clientId = '65c000000000000000000002';
const startsAt = '2026-10-12T11:00:00.000Z'; // 4:00 pm in Karachi

/// The briefings fake, plus a calendar that has one appointment on 12 Oct.
class RoutingApi extends BriefingApi {
  final calendarDays = <String>[];

  @override
  Future<CalendarView> calendar(
    String businessId, {
    required String from,
    required String to,
    String? staffId,
    bool includeCancelled = false,
  }) async {
    calendarDays.add(from);
    return CalendarView.fromJson({
      'timezone': 'Asia/Karachi',
      'staff': <Object>[],
      'days': [
        {
          'date': from,
          'entries': [
            if (from == '2026-10-12')
              {
                'id': bookingId,
                'staffId': 'staff-1',
                'staffName': 'Ayesha',
                'clientId': clientId,
                'clientName': 'Zara Ali',
                'clientPhone': '923001234567',
                'serviceId': 'service-1',
                'serviceName': 'Facial',
                'startsAt': startsAt,
                'endsAt': '2026-10-12T12:00:00.000Z',
                'durationMinutes': 60,
                'status': 'confirmed',
                'priceMinor': 150000,
                'source': 'whatsapp',
              },
          ],
          'blocks': <Object>[],
        },
      ],
    });
  }

  @override
  Future<ReviewPage> reviews(String businessId, {String filter = 'all', int skip = 0}) async =>
      throw const ApiException(ApiErrorKind.network, 'No internet connection');

  @override
  Future<ClientProfileDetail> clientProfile(String businessId, String clientId) async =>
      throw const ApiException(ApiErrorKind.network, 'No internet connection');
}

void main() {
  group('notification targets', () {
    test('an appointment push carries its booking and start time', () {
      final route = PushService.notificationRoute({
        'route': '/appointment',
        'businessId': 'business',
        'bookingId': bookingId,
        'startsAt': startsAt,
      });
      final target = PushTarget.parse(route!)!;
      expect(target.path, '/appointment');
      expect(target.bookingId, bookingId);
      expect(target.at, DateTime.parse(startsAt));
      expect(target.businessId, 'business');
    });

    test('an appointment push without a usable booking opens the appointment list', () {
      for (final data in <Map<String, dynamic>>[
        {'route': '/appointment'},
        {'route': '/appointment', 'bookingId': 'not-an-id', 'startsAt': startsAt},
        {'route': '/appointment', 'bookingId': bookingId, 'startsAt': 'yesterday'},
      ]) {
        expect(PushService.notificationRoute(data), '/appointments');
      }
      expect(
        PushService.notificationRoute({'route': '/appointment', 'businessId': 'b2'}),
        '/appointments?businessId=b2',
      );
    });

    test('a customer push needs a well-formed customer id', () {
      expect(PushService.notificationRoute({'route': '/client', 'clientId': clientId}), '/client?clientId=$clientId');
      expect(PushService.notificationRoute({'route': '/client'}), isNull);
      expect(PushService.notificationRoute({'route': '/client', 'clientId': '../x'}), isNull);
    });

    test('ids a route does not use are not carried', () {
      expect(PushService.notificationRoute({'route': '/reviews', 'bookingId': bookingId, 'clientId': clientId}), '/reviews');
    });

    test('parse refuses unknown paths, unknown keys, repeats and bad values', () {
      for (final route in [
        '/settings',
        'https://example.test/qr',
        '/qr?next=/admin',
        '/qr?businessId=a&businessId=b',
        '/client?clientId=ABC',
        '/appointment?bookingId=$bookingId',
        '/appointment?bookingId=$bookingId&at=soon',
        '/qr#fragment',
      ]) {
        expect(PushTarget.parse(route), isNull, reason: route);
      }
      for (final path in ['/reviews', '/grow', '/setup', '/profile', '/photos', '/qr', '/plan']) {
        expect(PushTarget.parse(path)?.path, path);
      }
    });

    test('a target survives a round trip through its route string', () {
      final target = PushTarget('/appointment', businessId: 'b1', bookingId: bookingId, at: DateTime.parse(startsAt));
      final again = PushTarget.parse(target.toRoute())!;
      expect((again.businessId, again.bookingId, again.at), ('b1', bookingId, DateTime.parse(startsAt)));
    });
  });

  group('notification ids', () {
    test('are stable, and stay below the range kept for local reminders', () {
      expect(pushNotificationId('booking.cancelled:$bookingId'), pushNotificationId('booking.cancelled:$bookingId'));
      expect(pushNotificationId('booking.cancelled:$bookingId'), isNot(pushNotificationId('booking.created:$bookingId')));
      for (final key in ['', 'a', 'booking.created:$bookingId', 'x' * 500]) {
        final id = pushNotificationId(key);
        expect(id, greaterThanOrEqualTo(0));
        expect(id, lessThan(kLocalNotificationIdBase));
      }
    });

    test('the same event about the same booking is the same notification', () {
      expect(
        PushService.foregroundKey({'kind': 'booking.rescheduled', 'bookingId': bookingId}, fallback: 'm1'),
        'booking.rescheduled:$bookingId',
      );
      expect(
        PushService.foregroundKey({'kind': 'session.disconnected', 'businessId': 'b1'}, fallback: 'm1'),
        'session.disconnected:b1',
      );
      expect(PushService.foregroundKey({'route': '/qr'}, fallback: 'm1'), 'm1');
    });
  });

  group('launch from a local notification', () {
    NotificationAppLaunchDetails launched(String? payload, {bool didLaunch = true}) => NotificationAppLaunchDetails(
      didLaunch,
      notificationResponse: NotificationResponse(
        notificationResponseType: NotificationResponseType.selectedNotification,
        payload: payload,
      ),
    );

    test('routes the tapped reminder once the app starts', () {
      final route = '/appointment?bookingId=$bookingId&at=$startsAt';
      expect(PushService.launchRoute(launched(route)), PushTarget.parse(route)!.toRoute());
    });

    test('ignores a normal launch, an empty payload and a foreign one', () {
      expect(PushService.launchRoute(null), isNull);
      expect(PushService.launchRoute(launched('/qr', didLaunch: false)), isNull);
      expect(PushService.launchRoute(launched('')), isNull);
      expect(PushService.launchRoute(launched('https://example.test')), isNull);
    });
  });

  group('opening a notification', () {
    late RoutingApi api;
    late FakeAuth auth;
    setUp(() {
      api = RoutingApi();
      auth = FakeAuth(api)..signIn();
    });
    tearDown(() => auth.dispose());

    Future<FakePush> mount(WidgetTester tester) async {
      tester.view.physicalSize = const Size(1080, 2400);
      tester.view.devicePixelRatio = 2.75;
      addTearDown(tester.view.reset);
      final push = FakePush();
      await tester.pumpWidget(ScalivoOwnerApp(auth: auth, push: push));
      await tester.pumpAndSettle();
      return push;
    }

    int homeTab(WidgetTester tester) => tester
        .widget<IndexedStack>(find.descendant(of: find.byType(HomeScreen), matching: find.byType(IndexedStack)).first)
        .index!;

    testWidgets('an appointment opens the calendar on its day with the booking open', (tester) async {
      final push = await mount(tester);
      push.tap!('/appointment?bookingId=$bookingId&at=$startsAt');
      await tester.pumpAndSettle();
      expect(homeTab(tester), HomeTab.calendar);
      expect(api.calendarDays, contains('2026-10-12'));
      expect(find.text('Zara Ali'), findsWidgets);
      expect(find.byType(BottomSheet), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('an appointment that has gone keeps the day open and says so', (tester) async {
      final push = await mount(tester);
      push.tap!('/appointment?bookingId=65b0000000000000000000ff&at=$startsAt');
      await tester.pumpAndSettle();
      expect(homeTab(tester), HomeTab.calendar);
      expect(find.byType(BottomSheet), findsNothing);
      expect(find.text('That appointment has changed or was cancelled.'), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('customer, reviews, setup and grow open where they belong', (tester) async {
      final push = await mount(tester);

      push.tap!('/client?clientId=$clientId');
      await tester.pumpAndSettle();
      expect(tester.widget<ClientProfileScreen>(find.byType(ClientProfileScreen)).clientId, clientId);
      Navigator.of(tester.element(find.byType(ClientProfileScreen))).pop();
      await tester.pumpAndSettle();

      push.tap!('/reviews');
      // The reviews screen keeps a loading indicator turning; settle by time.
      for (var i = 0; i < 3; i++) {
        await tester.pump(const Duration(milliseconds: 200));
      }
      expect(find.byType(ReviewsScreen), findsOneWidget);

      // A tab destination closes what is open and switches tab.
      push.tap!('/grow');
      await tester.pumpAndSettle();
      expect(find.byType(ReviewsScreen), findsNothing);
      expect(homeTab(tester), HomeTab.grow);

      push.tap!('/setup');
      await tester.pumpAndSettle();
      expect(homeTab(tester), HomeTab.today);
      await tester.pumpWidget(const SizedBox());
    });

    testWidgets('a malformed reminder payload opens nothing', (tester) async {
      final push = await mount(tester);
      push.tap!('/appointment?bookingId=$bookingId');
      push.tap!('/client');
      await tester.pumpAndSettle();
      expect(homeTab(tester), HomeTab.today);
      expect(find.byType(ClientProfileScreen), findsNothing);
      await tester.pumpWidget(const SizedBox());
    });
  });
}
