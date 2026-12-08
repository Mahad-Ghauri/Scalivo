import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:scalivo_owner/api/api_client.dart';
import 'package:scalivo_owner/api/briefing_models.dart';
import 'package:scalivo_owner/api/models.dart';
import 'package:scalivo_owner/main.dart';
import 'package:scalivo_owner/push/push_service.dart';
import 'package:scalivo_owner/screens/analytics_screen.dart';
import 'package:scalivo_owner/screens/briefings_screen.dart';
import 'package:scalivo_owner/screens/campaign_screen.dart';
import 'package:scalivo_owner/screens/plan_screen.dart';
import 'package:scalivo_owner/state/auth_controller.dart';
import 'package:scalivo_owner/theme.dart';

const briefingId = '65a000000000000000000001';
Map<String, dynamic> briefing({
  bool read = false,
  String body = 'One appointment today, worth Rs 1,500.',
  String? fullBody,
  String scheduledFor = '2026-10-10T02:00:00Z',
  List<Map<String, dynamic>> actions = const [],
}) => {
  'id': briefingId,
  'kind': 'daily',
  'headline': 'Your morning summary',
  'body': body,
  'fullBody': fullBody,
  'scheduledFor': scheduledFor,
  'phrasedBy': 'template',
  'readAt': read ? '2026-10-10T03:00:00Z' : null,
  'actions': actions,
};

/// What the Learning Layer reports; see backend agent/learning.ts.
Map<String, dynamic> learning({
  String cadence = 'daily',
  String detail = 'full',
  String? notice,
  int sent = 0,
  int opened = 0,
  int fromPush = 0,
}) => {
  'cadence': cadence,
  'detail': detail,
  'engagement': {
    'days': 30,
    'sent': sent,
    'opened': opened,
    'openRate': sent == 0 ? null : opened / sent,
    'fromPush': fromPush,
    'medianMinutesToOpen': null,
    'expanded': 0,
    'acted': 0,
  },
  'lastChange': null,
  'notice': notice,
};

Map<String, dynamic> feed({
  bool read = false,
  bool enabled = true,
  int hour = 7,
  String frequency = 'auto',
  String detail = 'auto',
  Map<String, dynamic>? learningJson,
  Map<String, dynamic>? briefingJson,
}) => {
  'settings': {
    'enabled': enabled,
    'hour': hour,
    'whatsappTo': null,
    'frequency': frequency,
    'detail': detail,
    'learning': ?learningJson,
  },
  'briefings': [briefingJson ?? briefing(read: read)],
  'unread': read ? 0 : 1,
};
const fixtureMe = Me(
  name: 'Test Owner',
  email: 'owner@example.test',
  businesses: [
    BusinessSummary(
      id: 'business',
      name: 'Test Business',
      category: 'salon',
      whatsappStatus: 'created',
      whatsappIntent: 'stopped',
    ),
  ],
);

class BriefingApi extends ApiClient {
  bool read = false, enabled = true, fail = false, empty = false;
  int hour = 7, reads = 0, loads = 0;
  String frequency = 'auto', detail = 'auto';
  Map<String, dynamic>? learningJson;
  Map<String, dynamic> Function()? briefingJson;
  Completer<void>? receipt;
  final settingsWrites = <Map<String, Object>>[];
  final readVias = <String>[];
  final engagements = <String>[];
  // The plan screen opened by a renewal push. Failing keeps the test offline;
  // the screen's own tests cover what it shows.
  @override
  Future<PlanSummary> plan(String businessId) async =>
      throw const ApiException(ApiErrorKind.network, 'No internet connection');

  @override
  Future<BriefingFeed> briefings(String businessId) async {
    loads++;
    if (fail) {
      throw const ApiException(ApiErrorKind.network, 'No internet connection');
    }
    final json = feed(
      read: read,
      enabled: enabled,
      hour: hour,
      frequency: frequency,
      detail: detail,
      learningJson: learningJson,
      briefingJson: briefingJson?.call(),
    );
    if (empty) json['briefings'] = [];
    return BriefingFeed.fromJson(json);
  }

  @override
  Future<void> markBriefingRead(
    String businessId,
    String id, {
    String via = 'list',
  }) async {
    reads++;
    readVias.add(via);
    if (receipt != null) await receipt!.future;
    if (fail) {
      throw const ApiException(ApiErrorKind.network, 'No internet connection');
    }
    read = true;
  }

  @override
  Future<void> recordBriefingEngagement(
    String businessId,
    String id,
    String event,
  ) async {
    engagements.add(event);
    read = true;
  }

  @override
  Future<AgentSettings> updateAgentSettings(
    String businessId, {
    bool? enabled,
    int? hour,
    String? frequency,
    String? detail,
  }) async {
    settingsWrites.add({
      'enabled': ?enabled,
      'hour': ?hour,
      'frequency': ?frequency,
      'detail': ?detail,
    });
    if (fail) {
      throw const ApiException(ApiErrorKind.network, 'No internet connection');
    }
    if (enabled != null) this.enabled = enabled;
    if (hour != null) this.hour = hour;
    if (frequency != null) this.frequency = frequency;
    if (detail != null) this.detail = detail;
    return AgentSettings.fromJson({'enabled': this.enabled, 'hour': this.hour});
  }

  @override
  Future<CalendarView> calendar(
    String businessId, {
    required String from,
    required String to,
    String? staffId,
    bool includeCancelled = false,
  }) async => CalendarView(
    timezone: 'Asia/Karachi',
    staff: const [],
    days: [CalendarDay(date: from, entries: const [], blocks: const [])],
  );
  @override
  Future<List<ServiceItem>> services(String businessId) async => [];
  @override
  Future<List<StaffSummary>> staff(String businessId) async => [];
  @override
  Future<SetupChecklist> setupChecklist(String businessId) async =>
      throw const ApiException(ApiErrorKind.network, 'Unavailable');
}

class FakeAuth extends AuthController {
  FakeAuth(ApiClient api) : super(api: api);
  bool closed = false;
  @override
  void dispose() {
    if (closed) return;
    closed = true;
    super.dispose();
  }

  @override
  Future<void> restore() async {}
  @override
  Future<void> refreshSession() async {}
  void signIn() {
    me = fixtureMe;
    status = AuthStatus.signedIn;
    notifyListeners();
  }

  void signOut() {
    me = null;
    status = AuthStatus.signedOut;
    notifyListeners();
  }
}

class FakePush extends PushService {
  void Function(String)? tap;
  bool disposed = false;
  @override
  Future<void> ensureChannels() async {}
  @override
  void onNotificationTap(void Function(String) handler) {
    tap = handler;
  }

  @override
  void dispose() {
    disposed = true;
    tap = null;
  }
}

void main() {
  test('notification payload accepts only supported routes and bounded business IDs', () {
    expect(
      PushService.notificationRoute({'route': '/briefings'}),
      '/briefings',
    );
    expect(
      PushService.notificationRoute({
        'route': '/qr',
        'businessId': 'business-2',
      }),
      '/qr?businessId=business-2',
    );
    expect(PushService.notificationRoute({'route': '/plan'}), '/plan');
    expect(
      PushService.notificationRoute({'route': '/briefings', 'briefingId': briefingId}),
      '/briefings?briefingId=$briefingId',
    );
    expect(
      PushService.notificationRoute({'route': '/briefings', 'briefingId': '../x'}),
      isNull,
    );
    for (final data in <Map<String, dynamic>>[
      {'route': 'https://example.test'},
      {'route': '/briefings', 'businessId': '../foreign'},
      {'route': '/briefings', 'businessId': 42},
      {'route': '/briefings', 'businessId': 'x' * 81},
    ]) {
      expect(PushService.notificationRoute(data), isNull);
    }
  });
  late BriefingApi api;
  late FakeAuth auth;
  setUp(() {
    api = BriefingApi();
    auth = FakeAuth(api)..signIn();
  });
  tearDown(() {
    auth.dispose();
  });
  Future<void> mount(
    WidgetTester tester, {
    bool large = false,
    bool fromPush = false,
    String? pushBriefingId,
  }) async {
    await tester.pumpWidget(
      ChangeNotifierProvider<AuthController>.value(
        value: auth,
        child: MaterialApp(
          theme: buildScalivoTheme(),
          home: BriefingsScreen(fromPush: fromPush, pushBriefingId: pushBriefingId),
          builder: large
              ? (context, child) => MediaQuery(
                  data: MediaQuery.of(context)
                      .copyWith(textScaler: const TextScaler.linear(2)),
                  child: child!,
                )
              : null,
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> reveal(WidgetTester tester, Finder finder, {bool up = false}) async {
    await tester.scrollUntilVisible(
      finder,
      up ? -250 : 250,
      scrollable: find.byType(Scrollable).first,
    );
    await tester.ensureVisible(finder);
    await tester.pumpAndSettle();
  }

  test('API bounds input and requests the capped authenticated feed', () async {
    final requests = <http.Request>[];
    final client = ApiClient(
      client: MockClient((request) async {
        requests.add(request);
        return http.Response(
          jsonEncode(request.method == 'PATCH' ? feed()['settings'] : feed()),
          200,
        );
      }),
    )..token = 'test-token';
    await client.briefings('business');
    await client.updateAgentSettings('business', hour: 9);
    expect(requests.first.url.queryParameters, {'limit': '20'});
    expect(requests.first.headers['Authorization'], 'Bearer test-token');
    expect(jsonDecode(requests.last.body), {'hour': 9});
    expect(
      () => client.updateAgentSettings('business', hour: 12),
      throwsA(isA<ApiException>()),
    );
    expect(
      () => client.markBriefingRead('business', '../foreign'),
      throwsA(isA<ApiException>()),
    );
    expect(requests, hasLength(2));
  });

  test(
    'malformed briefing contracts fail as controlled generic errors',
    () async {
      for (final changed in [
        {
          ...feed(),
          'briefings': [
            {...briefing(), 'kind': 'execute'},
          ],
        },
        {
          ...feed(),
          'briefings': [
            {...briefing(), 'body': 'x' * 701},
          ],
        },
        {
          ...feed(),
          'settings': {'enabled': true, 'hour': 23},
        },
      ]) {
        final client = ApiClient(
          client: MockClient(
            (_) async => http.Response(jsonEncode(changed), 200),
          ),
        );
        await expectLater(
          client.briefings('business'),
          throwsA(
            isA<ApiException>().having(
              (e) => e.kind,
              'kind',
              ApiErrorKind.server,
            ),
          ),
        );
      }
    },
  );

  test('suggestions allow only existing app destinations and valid dates', () {
    Widget? destination(String href) => briefingActionScreen(
      BriefingAction.fromJson({'label': 'Open', 'href': href}),
    );
    expect(destination('/analytics'), isA<AnalyticsScreen>());
    expect(
      destination('/grow/broadcast?audience=at_risk'),
      isA<CampaignScreen>(),
    );
    expect(destination('/calendar?date=2026-10-10&view=day'), isNotNull);
    for (final href in [
      'https://example.test',
      '//example.test/analytics',
      '/services',
      '/agent/run',
      '/calendar?date=2026-02-30',
      '/calendar?view=week',
      '/grow/broadcast?audience=lapsed&audience=at_risk',
      '/analytics?token=secret',
    ]) {
      expect(destination(href), isNull, reason: href);
    }
  });

  testWidgets(
    'read state changes only after an explicit successful receipt and cannot duplicate',
    (tester) async {
      await mount(tester);
      expect(api.reads, 0);
      expect(find.text('Written from your numbers'), findsOneWidget);
      final button = find.text('Mark as read');
      await reveal(tester, button);
      api.receipt = Completer<void>();
      await tester.tap(button);
      await tester.tap(button);
      await tester.pump();
      expect(api.reads, 1);
      api.receipt!.complete();
      await tester.pumpAndSettle();
      expect(find.text('Mark as read'), findsNothing);
      expect(find.text('0 unread across your history'), findsOneWidget);
    },
  );

  testWidgets(
    'failed read receipt keeps the briefing unread and provides retry',
    (tester) async {
      await mount(tester);
      api.fail = true;
      final button = find.text('Mark as read');
      await reveal(tester, button);
      await tester.tap(button);
      await tester.pumpAndSettle();
      expect(api.read, false);
      expect(find.text('Unread'), findsOneWidget);
      api.fail = false;
      // The error sits at the top of the page, above the settings.
      await reveal(tester, find.text('Try again'), up: true);
      await tester.tap(find.text('Try again'));
      await tester.pumpAndSettle();
      expect(find.text('No internet connection'), findsNothing);
    },
  );

  testWidgets('settings save partial updates and use business-local hours', (
    tester,
  ) async {
    await mount(tester);
    await tester.tap(find.byType(DropdownButtonFormField<int>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('9:00 AM').last);
    await tester.pumpAndSettle();
    expect(api.settingsWrites.single, {'hour': 9});
    await tester.tap(find.byType(SwitchListTile));
    await tester.pumpAndSettle();
    expect(api.settingsWrites.last, {'enabled': false});
    expect(find.textContaining('Asia/Karachi'), findsOneWidget);
  });

  testWidgets('failed time update restores the persisted selection', (
    tester,
  ) async {
    await mount(tester);
    api.fail = true;
    await tester.tap(find.byType(DropdownButtonFormField<int>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('9:00 AM').last);
    await tester.pumpAndSettle();
    expect(api.hour, 7);
    expect(find.text('7:00 AM'), findsOneWidget);
  });

  testWidgets('paused empty inbox and large text remain usable', (
    tester,
  ) async {
    api.empty = true;
    api.enabled = false;
    await mount(tester, large: true);
    await reveal(tester, find.textContaining('Briefings are paused.'));
    expect(find.textContaining('Briefings are paused.'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'cold-start notification waits for auth and opens the briefing inbox',
    (tester) async {
      auth.status = AuthStatus.unknown;
      auth.me = null;
      final push = FakePush();
      await tester.pumpWidget(ScalivoOwnerApp(auth: auth, push: push));
      await tester.pump();
      push.tap!('/briefings');
      await tester.pump();
      expect(find.byType(BriefingsScreen), findsNothing);
      auth.signIn();
      await tester.pumpAndSettle();
      expect(find.byType(BriefingsScreen), findsOneWidget);
      auth.signOut();
      await tester.pumpAndSettle();
      expect(find.byType(BriefingsScreen), findsNothing);
      await tester.pumpWidget(const SizedBox());
      expect(push.disposed, true);
    },
  );

  testWidgets('a renewal reminder opens the plan screen', (tester) async {
    final push = FakePush();
    await tester.pumpWidget(ScalivoOwnerApp(auth: auth, push: push));
    await tester.pumpAndSettle();
    push.tap!('/plan');
    await tester.pumpAndSettle();
    expect(find.byType(PlanScreen), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets(
    'signed-out and unknown notification routes cannot open protected screens',
    (tester) async {
      auth.signOut();
      final push = FakePush();
      await tester.pumpWidget(ScalivoOwnerApp(auth: auth, push: push));
      await tester.pumpAndSettle();
      push.tap!('/briefings');
      push.tap!('https://example.test');
      await tester.pumpAndSettle();
      expect(find.byType(BriefingsScreen), findsNothing);
      await tester.pumpWidget(const SizedBox());
    },
  );

  testWidgets(
    'business notification checks membership and clears old business screens',
    (tester) async {
      auth.me = Me(
        name: fixtureMe.name,
        email: fixtureMe.email,
        businesses: [
          ...fixtureMe.businesses,
          const BusinessSummary(
            id: 'second',
            name: 'Second Business',
            category: 'salon',
            whatsappStatus: 'created',
            whatsappIntent: 'stopped',
          ),
        ],
      );
      final push = FakePush();
      await tester.pumpWidget(ScalivoOwnerApp(auth: auth, push: push));
      await tester.pumpAndSettle();
      for (final route in [
        '/briefings?businessId=foreign',
        '/briefings?businessId=second&businessId=business',
        '/briefings?other=second',
      ]) {
        push.tap!(route);
        await tester.pumpAndSettle();
        expect(find.byType(BriefingsScreen), findsNothing);
        expect(auth.business!.id, 'business');
      }
      push.tap!('/briefings?businessId=second');
      await tester.pumpAndSettle();
      expect(auth.business!.id, 'second');
      expect(find.byType(BriefingsScreen), findsOneWidget);
      auth.selectBusiness('business');
      await tester.pumpAndSettle();
      expect(find.byType(BriefingsScreen), findsNothing);
      await tester.pumpWidget(const SizedBox());
    },
  );

  /* ------------------------------------------- the Learning Layer (3.4) */

  test('learning settings and engagement are sent and validated', () async {
    final requests = <http.Request>[];
    final client = ApiClient(
      client: MockClient((request) async {
        requests.add(request);
        return http.Response(
          jsonEncode(
            request.method == 'PATCH'
                ? feed(learningJson: learning())['settings']
                : {'readAt': '2026-10-10T03:00:00Z'},
          ),
          200,
        );
      }),
    )..token = 'test-token';
    await client.markBriefingRead('business', briefingId, via: 'push');
    await client.recordBriefingEngagement('business', briefingId, 'expanded');
    final saved = await client.updateAgentSettings(
      'business',
      frequency: 'notable',
      detail: 'short',
    );
    expect(jsonDecode(requests[0].body), {'via': 'push'});
    expect(requests[1].url.path, endsWith('/agent/briefings/$briefingId/engagement'));
    expect(jsonDecode(requests[1].body), {'event': 'expanded'});
    expect(jsonDecode(requests[2].body), {'frequency': 'notable', 'detail': 'short'});
    expect(saved.learning?.cadence, 'daily');
    for (final call in [
      () => client.updateAgentSettings('business', frequency: 'hourly'),
      () => client.updateAgentSettings('business', detail: 'medium'),
      () => client.markBriefingRead('business', briefingId, via: 'email'),
      () => client.recordBriefingEngagement('business', briefingId, 'liked'),
    ]) {
      expect(call, throwsA(isA<ApiException>()));
    }
    expect(requests, hasLength(3));
  });

  test('a malformed learning report is rejected, an absent one is tolerated', () {
    expect(AgentSettings.fromJson({'enabled': true, 'hour': 7}).frequency, 'auto');
    expect(
      () => AgentSettings.fromJson({
        ...feed()['settings'] as Map<String, dynamic>,
        'learning': learning(cadence: 'hourly'),
      }),
      throwsFormatException,
    );
    expect(
      () => AgentSettings.fromJson({
        ...feed()['settings'] as Map<String, dynamic>,
        'frequency': 'sometimes',
      }),
      throwsFormatException,
    );
  });

  testWidgets('owner can pin how often and how much', (tester) async {
    await mount(tester);
    await tester.tap(find.text('Automatic (learns from what you open)'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Every day').last);
    await tester.pumpAndSettle();
    expect(api.settingsWrites.last, {'frequency': 'daily'});

    await tester.tap(find.byType(DropdownButtonFormField<String>).last);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Short').last);
    await tester.pumpAndSettle();
    expect(api.settingsWrites.last, {'detail': 'short'});
  });

  testWidgets('says what it learned and links to the settings', (tester) async {
    api.learningJson = learning(
      cadence: 'notable',
      notice: '12 of your last 14 morning summaries went unopened, so they now come only on days with something to act on.',
      sent: 14,
      opened: 2,
      fromPush: 1,
    );
    await mount(tester);
    final notice = find.textContaining('12 of your last 14');
    await reveal(tester, notice);
    expect(notice, findsOneWidget);
    expect(
      find.textContaining('you opened 2 of 14, 1 from notifications'),
      findsOneWidget,
    );
    expect(find.textContaining('only mornings with something to act on'), findsOneWidget);
    await tester.tap(find.text('Change'));
    await tester.pumpAndSettle();
    expect(find.text('Summaries on your phone'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('a long briefing is folded; Show more reveals it and is recorded', (
    tester,
  ) async {
    final long = 'Five appointments today. ${'Plenty to say. ' * 20}The end.';
    api.briefingJson = () => briefing(body: long);
    await mount(tester);
    expect(find.text(long), findsNothing);
    final more = find.text('Show more');
    await reveal(tester, more);
    await tester.tap(more);
    await tester.pumpAndSettle();
    expect(find.text(long), findsOneWidget);
    expect(find.text('Show more'), findsNothing);
    expect(api.engagements, ['expanded']);
  });

  testWidgets('a short briefing keeps the full text behind Show more', (tester) async {
    api.briefingJson = () => briefing(
      body: '2 appointments, worth Rs 3,000.',
      fullBody: '2 appointments today, worth Rs 3,000. First at 10:00 AM.',
    );
    await mount(tester);
    expect(find.text('2 appointments, worth Rs 3,000.'), findsOneWidget);
    await reveal(tester, find.text('Show more'));
    await tester.tap(find.text('Show more'));
    await tester.pumpAndSettle();
    expect(find.textContaining('First at 10:00 AM'), findsOneWidget);
  });

  testWidgets('following a link is recorded as acting on it', (tester) async {
    api.briefingJson = () => briefing(
      actions: [
        {'label': 'See the numbers', 'href': '/analytics'},
      ],
    );
    await mount(tester);
    final link = find.text('See the numbers');
    await reveal(tester, link);
    await tester.tap(link);
    await tester.pump();
    expect(api.engagements, ['acted']);
  });

  testWidgets('opened from a notification: the recent briefing is read via push, once', (
    tester,
  ) async {
    final recent = DateTime.now()
        .subtract(const Duration(hours: 1))
        .toUtc()
        .toIso8601String();
    api.briefingJson = () => briefing(read: api.read, scheduledFor: recent);
    await mount(tester, fromPush: true);
    expect(api.readVias, ['push']);
    await tester.drag(find.byType(Scrollable).first, const Offset(0, 300));
    await tester.pumpAndSettle();
    expect(api.readVias, ['push']);
  });

  testWidgets('an old briefing is not credited to the notification', (tester) async {
    await mount(tester, fromPush: true);
    expect(api.reads, 0);
  });

  testWidgets('opening from the list never claims a push', (tester) async {
    final recent = DateTime.now().toUtc().toIso8601String();
    api.briefingJson = () => briefing(scheduledFor: recent);
    await mount(tester);
    expect(api.reads, 0);
  });

  testWidgets('a push naming its briefing credits exactly that one, however old', (tester) async {
    await mount(tester, fromPush: true, pushBriefingId: briefingId);
    expect(api.readVias, ['push']);
  });

  testWidgets('a push naming another briefing credits nothing', (tester) async {
    final recent = DateTime.now().toUtc().toIso8601String();
    api.briefingJson = () => briefing(scheduledFor: recent);
    await mount(tester, fromPush: true, pushBriefingId: '65a0000000000000000000ff');
    expect(api.reads, 0);
  });
}
