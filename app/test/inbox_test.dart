import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:scalivo_owner/api/api_client.dart';
import 'package:scalivo_owner/api/inbox_models.dart';
import 'package:scalivo_owner/api/models.dart';
import 'package:scalivo_owner/screens/inbox_screen.dart';
import 'package:scalivo_owner/state/auth_controller.dart';
import 'package:scalivo_owner/theme.dart';

const bookingId = '65a0000000000000000000b1';
const clientId = '65a0000000000000000000c1';

Map<String, dynamic> wire(
  String id,
  String title,
  String createdAt, {
  String channel = 'scalivo.bookings',
  String? kind,
  String? route,
  bool read = false,
  Map<String, dynamic> extra = const {},
}) => {
  'id': id,
  'kind': kind,
  'title': title,
  'body': '$title body',
  'channel': channel,
  'route': route,
  'bookingId': null,
  'clientId': null,
  'startsAt': null,
  'createdAt': createdAt,
  'read': read,
  ...extra,
};

class InboxApi extends ApiClient {
  InboxApi() : super(client: MockClient((_) async => http.Response('{}', 500)));

  List<Map<String, dynamic>> rows = [];
  int unread = 0, counts = 0, loads = 0;
  String? nextBefore;
  final reads = <List<String>?>[];
  bool failRead = false;

  @override
  Future<InboxPage> inbox(String businessId, {String? before, int limit = 30}) async {
    loads++;
    return InboxPage.fromJson({'notifications': rows, 'nextBefore': before == null ? nextBefore : null, 'unread': unread});
  }

  @override
  Future<int> inboxUnreadCount(String businessId) async {
    counts++;
    return unread;
  }

  @override
  Future<int> markInboxRead(String businessId, {List<String>? ids}) async {
    reads.add(ids);
    if (failRead) throw const ApiException(ApiErrorKind.network, 'No internet connection');
    unread = ids == null ? 0 : (unread - ids.length).clamp(0, unread);
    return unread;
  }
}

class FakeAuth extends AuthController {
  FakeAuth(ApiClient api) : super(api: api) {
    me = const Me(
      name: 'Owner',
      email: 'owner@example.test',
      businesses: [
        BusinessSummary(id: 'business', name: 'Glow', category: 'salon', whatsappStatus: 'live', whatsappIntent: 'running'),
      ],
    );
    status = AuthStatus.signedIn;
  }
  @override
  Future<void> restore() async {}
  @override
  Future<void> refreshSession() async {}
}

void main() {
  // Noon in Karachi on 8 December.
  final now = DateTime.utc(2026, 12, 8, 7);
  late InboxApi api;
  late FakeAuth auth;
  late List<String> opened;

  setUp(() {
    api = InboxApi();
    auth = FakeAuth(api);
    opened = [];
  });

  Future<void> mount(WidgetTester tester, Widget home) async {
    await tester.pumpWidget(
      ChangeNotifierProvider<AuthController>.value(
        value: auth,
        child: MaterialApp(theme: buildScalivoTheme(), home: home),
      ),
    );
    await tester.pumpAndSettle();
  }

  Widget inbox() => InboxScreen(onOpen: opened.add, clock: () => now);

  test('parses the wire format and rejects a bad id', () {
    final n = InboxNotification.fromJson(wire('65a000000000000000000001', 'New booking', '2026-12-08T05:00:00Z',
        route: '/appointment', extra: {'bookingId': bookingId, 'startsAt': '2026-12-09T10:00:00Z'}));
    expect(n.pushData('business'), {
      'route': '/appointment',
      'businessId': 'business',
      'bookingId': bookingId,
      'startsAt': '2026-12-09T10:00:00.000Z',
    });
    expect(() => InboxNotification.fromJson(wire('nope', 'x', '2026-12-08T05:00:00Z')), throwsFormatException);
  });

  test('API calls the inbox routes and validates ids', () async {
    final requests = <http.Request>[];
    final client = ApiClient(
      client: MockClient((request) async {
        requests.add(request);
        if (request.url.path.endsWith('/unread-count')) return http.Response('{"unread":4}', 200);
        if (request.url.path.endsWith('/read')) return http.Response('{"updated":1,"unread":3}', 200);
        return http.Response(jsonEncode({'notifications': [], 'nextBefore': null, 'unread': 4}), 200);
      }),
    );
    expect(await client.inboxUnreadCount('business'), 4);
    expect((await client.inbox('business', before: '65a000000000000000000009')).unread, 4);
    expect(await client.markInboxRead('business', ids: ['65a000000000000000000001']), 3);
    expect(await client.markInboxRead('business'), 3);
    expect(requests.map((r) => '${r.method} ${r.url.path}'), [
      'GET /businesses/business/notifications/unread-count',
      'GET /businesses/business/notifications',
      'POST /businesses/business/notifications/read',
      'POST /businesses/business/notifications/read',
    ]);
    expect(requests[1].url.queryParameters, {'limit': '30', 'before': '65a000000000000000000009'});
    expect(jsonDecode(requests[2].body), {'ids': ['65a000000000000000000001']});
    expect(jsonDecode(requests[3].body), {'all': true});
    expect(() => client.markInboxRead('business', ids: ['../x']), throwsA(isA<ApiException>()));
    expect(() => client.inbox('business', before: 'bad'), throwsA(isA<ApiException>()));
  });

  testWidgets('groups by business day, newest first', (tester) async {
    api
      ..rows = [
        wire('65a000000000000000000003', 'New booking', '2026-12-08T05:00:00Z'),
        // 11:30 PM in Karachi on the 7th.
        wire('65a000000000000000000002', 'Review received', '2026-12-07T18:30:00Z', kind: 'review.good', read: true),
        // 1 Dec in UTC but already 2 Dec in Karachi.
        wire('65a000000000000000000001', 'WhatsApp is down', '2026-12-01T20:00:00Z', channel: 'scalivo.session_health', kind: 'session.down'),
      ]
      ..unread = 2;
    await mount(tester, inbox());

    final today = tester.getTopLeft(find.text('Today')).dy;
    final yesterday = tester.getTopLeft(find.text('Yesterday')).dy;
    final earlier = tester.getTopLeft(find.text('Earlier')).dy;
    expect(today < tester.getTopLeft(find.text('New booking')).dy, isTrue);
    expect(tester.getTopLeft(find.text('New booking')).dy < yesterday, isTrue);
    expect(yesterday < tester.getTopLeft(find.text('Review received')).dy, isTrue);
    expect(tester.getTopLeft(find.text('Review received')).dy < earlier, isTrue);
    expect(find.text('10:00 AM'), findsOneWidget);
    expect(find.text('11:30 PM'), findsOneWidget);
    expect(find.textContaining('2 Dec'), findsOneWidget);
    expect(find.byKey(const ValueKey('unread-dot')), findsNWidgets(2));
    expect(find.byIcon(Icons.wifi_off_rounded), findsOneWidget);
    expect(find.byIcon(Icons.star_outline_rounded), findsOneWidget);
  });

  testWidgets('tapping marks read and opens the route its push would', (tester) async {
    api
      ..rows = [
        wire('65a000000000000000000002', 'New booking', '2026-12-08T05:00:00Z',
            kind: 'booking.created', route: '/appointment', extra: {'bookingId': bookingId, 'startsAt': '2026-12-09T10:00:00Z'}),
        wire('65a000000000000000000001', 'Ayesha needs help', '2026-12-08T04:00:00Z',
            kind: 'customer.help', route: '/client', extra: {'clientId': clientId}),
      ]
      ..unread = 2;
    await mount(tester, inbox());

    await tester.tap(find.text('New booking'));
    await tester.pumpAndSettle();
    expect(api.reads, [['65a000000000000000000002']]);
    expect(opened, ['/appointment?businessId=business&bookingId=$bookingId&at=2026-12-09T10%3A00%3A00.000Z']);
    expect(find.byKey(const ValueKey('unread-dot')), findsOneWidget);

    await tester.tap(find.text('Ayesha needs help'));
    await tester.pumpAndSettle();
    expect(opened.last, '/client?businessId=business&clientId=$clientId');
    expect(find.byKey(const ValueKey('unread-dot')), findsNothing);
    expect(find.text('Mark all read'), findsNothing);

    // Already read: opens again without another receipt.
    await tester.tap(find.text('New booking'));
    await tester.pumpAndSettle();
    expect(api.reads, hasLength(2));
    expect(opened, hasLength(3));
  });

  testWidgets('a notification without a route is only marked read', (tester) async {
    api
      ..rows = [wire('65a000000000000000000001', 'Access removed', '2026-12-08T05:00:00Z', channel: 'scalivo.account')]
      ..unread = 1;
    await mount(tester, inbox());
    await tester.tap(find.text('Access removed'));
    await tester.pumpAndSettle();
    expect(api.reads, hasLength(1));
    expect(opened, isEmpty);
  });

  testWidgets('mark all read, and the dot comes back if that fails', (tester) async {
    api
      ..rows = [
        wire('65a000000000000000000002', 'One', '2026-12-08T05:00:00Z'),
        wire('65a000000000000000000001', 'Two', '2026-12-08T04:00:00Z'),
      ]
      ..unread = 2
      ..failRead = true;
    await mount(tester, inbox());

    await tester.tap(find.text('Mark all read'));
    await tester.pumpAndSettle();
    expect(api.reads, [null]);
    expect(find.byKey(const ValueKey('unread-dot')), findsNWidgets(2));
    expect(find.text('No internet connection'), findsOneWidget);

    api.failRead = false;
    await tester.tap(find.text('Mark all read'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('unread-dot')), findsNothing);
    expect(find.text('Mark all read'), findsNothing);
  });

  testWidgets('empty, pull to refresh and older pages', (tester) async {
    await mount(tester, inbox());
    expect(find.text('Nothing yet'), findsOneWidget);

    api
      ..rows = [wire('65a000000000000000000002', 'Arrived later', '2026-12-08T05:00:00Z')]
      ..nextBefore = '65a000000000000000000002';
    await tester.fling(find.byType(ListView), const Offset(0, 400), 1000);
    await tester.pumpAndSettle();
    expect(find.text('Arrived later'), findsOneWidget);

    api.rows = [wire('65a000000000000000000001', 'Older one', '2026-12-01T05:00:00Z')];
    await tester.tap(find.text('Show older'));
    await tester.pumpAndSettle();
    expect(find.text('Older one'), findsOneWidget);
    expect(find.text('Arrived later'), findsOneWidget);
    expect(find.text('Show older'), findsNothing);
  });

  testWidgets('the bell shows unread, refreshes on a push and on resume, and opens the inbox', (tester) async {
    final pushes = StreamController<Map<String, String>>.broadcast();
    addTearDown(pushes.close);
    api.unread = 3;
    await mount(tester, Scaffold(backgroundColor: Sc.teal900, body: Center(child: InboxBell(pushEvents: pushes.stream))));
    expect(find.text('3'), findsOneWidget);
    expect(find.byTooltip('Notifications, 3 unread'), findsOneWidget);

    api.unread = 120;
    pushes.add({'kind': 'booking.created'});
    await tester.pumpAndSettle();
    expect(find.text('99+'), findsOneWidget);

    api.unread = 0;
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
    expect(find.byTooltip('Notifications'), findsOneWidget);
    expect(find.text('0'), findsNothing);

    api.unread = 1;
    await tester.tap(find.byType(IconButton));
    await tester.pumpAndSettle();
    expect(find.text('Notifications'), findsOneWidget); // the inbox's app bar
    final before = api.counts;
    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(api.counts, before + 1);
    expect(find.text('1'), findsOneWidget);
  });
}
