import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:scalivo_owner/api/api_client.dart';
import 'package:scalivo_owner/api/google_calendar_models.dart';
import 'package:scalivo_owner/api/models.dart';
import 'package:scalivo_owner/screens/google_calendar_screen.dart';
import 'package:scalivo_owner/state/auth_controller.dart';
import 'package:scalivo_owner/theme.dart';

/// Google Calendar sync in the owner app: the API contract and the settings
/// screen. The sync itself is backend/tests/google-calendar.test.ts.

const businessId = 'b1234567890abcdef1234567';
const ayesha = 'a1234567890abcdef1234567';
const bilal = 'c1234567890abcdef1234567';

Map<String, dynamic> status({
  bool configured = true,
  bool connected = true,
  String state = 'active',
  List<Map<String, dynamic>> calendars = const [],
}) => {
  'configured': configured,
  'connection': connected
      ? {
          'accountEmail': 'owner@example.test',
          'status': state,
          'includePhone': false,
          'lastSyncAt': '2026-12-08T07:00:00.000Z',
          'lastSyncOk': true,
          'lastError': null,
          'calendars': calendars,
        }
      : null,
  'available': connected && state == 'active'
      ? [
          {'id': 'owner@example.test', 'summary': 'Owner', 'primary': true, 'writable': true},
          {'id': 'ayesha-cal', 'summary': 'Ayesha', 'primary': false, 'writable': true},
        ]
      : null,
  'availableError': null,
  'staff': [
    {'id': ayesha, 'name': 'Ayesha'},
    {'id': bilal, 'name': 'Bilal'},
  ],
};

BusinessSummary business() => const BusinessSummary(
  id: businessId,
  name: 'Salon',
  category: 'salon',
  whatsappStatus: 'ready',
  whatsappIntent: 'live',
);

void main() {
  group('contract', () {
    test('parses a connection with its mapping and the account’s calendars', () {
      final parsed = GoogleCalendarStatus.fromJson(status(calendars: [
        {'calendarId': 'ayesha-cal', 'summary': 'Ayesha', 'staffId': ayesha, 'writable': true, 'lastSyncedAt': null},
        {'calendarId': 'owner@example.test', 'summary': 'Owner', 'staffId': null, 'writable': true, 'lastSyncedAt': null},
      ]));
      expect(parsed.configured, isTrue);
      expect(parsed.connection!.accountEmail, 'owner@example.test');
      expect(parsed.connection!.needsReconnect, isFalse);
      expect(parsed.connection!.calendars.map((c) => c.staffId), [ayesha, null]);
      expect(parsed.available!.map((c) => c.id), ['owner@example.test', 'ayesha-cal']);
      expect(parsed.staff.map((s) => s.name), ['Ayesha', 'Bilal']);
    });

    test('refuses a consent URL that is not Google’s', () async {
      final api = ApiClient(
        baseUrl: 'http://api.test',
        client: MockClient((_) async => http.Response(jsonEncode({'url': 'https://evil.test/auth'}), 200)),
      )..token = 'token';
      await expectLater(api.googleCalendarConnectUrl(businessId), throwsA(isA<ApiException>()));
    });
  });

  group('screen', () {
    late AuthController auth;
    late List<http.Request> requests;

    void signIn(Map<String, dynamic> Function() body, {Map<String, Object>? responses}) {
      requests = [];
      final api = ApiClient(
        baseUrl: 'http://api.test',
        client: MockClient((request) async {
          requests.add(request);
          final key = '${request.method} ${request.url.path}';
          if (responses != null && responses.containsKey(key)) {
            return http.Response(jsonEncode(responses[key]), 200);
          }
          if (request.method == 'GET') return http.Response(jsonEncode(body()), 200);
          return http.Response(jsonEncode({'ok': true}), 200);
        }),
      )..token = 'token';
      auth = AuthController(api: api)
        ..status = AuthStatus.signedIn
        ..me = Me(name: 'Owner', email: 'owner@example.test', businesses: [business()]);
    }

    tearDown(() => auth.dispose());

    Future<void> mount(WidgetTester tester, Widget screen) async {
      await tester.pumpWidget(
        ChangeNotifierProvider.value(
          value: auth,
          child: MaterialApp(theme: buildScalivoTheme(), home: screen),
        ),
      );
      await tester.pump();
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
      await tester.pumpAndSettle();
    }

    /// Lets the mock HTTP round trips (an action, then the reload) finish.
    Future<void> settle(WidgetTester tester) async {
      for (var i = 0; i < 6; i++) {
        await tester.pump();
        await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      }
      await tester.pumpAndSettle();
    }

    Future<void> reveal(WidgetTester tester, String text) async {
      await tester.scrollUntilVisible(find.text(text), 200);
      await tester.ensureVisible(find.text(text));
      await tester.pumpAndSettle();
    }

    testWidgets('not configured on the server: says so, offers nothing', (tester) async {
      signIn(() => status(configured: false, connected: false));
      await mount(tester, const GoogleCalendarScreen());
      expect(find.textContaining('isn’t available on this server'), findsOneWidget);
      expect(find.text('Connect Google Calendar'), findsNothing);
    });

    testWidgets('not connected: Connect opens Google’s consent page in the browser', (tester) async {
      signIn(
        () => status(connected: false),
        responses: {
          'POST /businesses/$businessId/google-calendar/connect': {
            'url': 'https://accounts.google.com/o/oauth2/v2/auth?state=x',
          },
        },
      );
      Uri? opened;
      await mount(tester, GoogleCalendarScreen(launcher: (uri) async {
        opened = uri;
        return true;
      }));
      await tester.tap(find.text('Connect Google Calendar'));
      await settle(tester);
      expect(opened?.host, 'accounts.google.com');
    });

    testWidgets('connected: shows the account, maps calendars and saves', (tester) async {
      signIn(() => status());
      await mount(tester, const GoogleCalendarScreen());
      expect(find.text('owner@example.test'), findsWidgets);
      expect(find.text('Connected'), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('google-calendar-ayesha-cal')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Ayesha').last);
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const ValueKey('google-calendar-owner@example.test')));
      await tester.pumpAndSettle();
      // Ayesha is taken by the other calendar, so she is not offered twice:
      // the only "Ayesha" item left is the other row's current selection.
      expect(find.widgetWithText(DropdownMenuItem<String?>, 'Ayesha'), findsOneWidget);
      expect(find.widgetWithText(DropdownMenuItem<String?>, 'Bilal'), findsWidgets);
      await tester.tap(find.text('Whole business').last);
      await tester.pumpAndSettle();

      await reveal(tester, 'Save');
      await tester.tap(find.text('Save'));
      await settle(tester);

      final put = requests.singleWhere((r) => r.method == 'PUT');
      expect(put.url.path, '/businesses/$businessId/google-calendar');
      expect(jsonDecode(put.body), {
        'calendars': [
          {'calendarId': 'ayesha-cal', 'staffId': ayesha},
          {'calendarId': 'owner@example.test', 'staffId': null},
        ],
        'includePhone': false,
      });
      expect(find.textContaining('Saved'), findsOneWidget);
    });

    testWidgets('needs reconnecting: offers Reconnect instead of the mapping', (tester) async {
      signIn(() => status(state: 'reconnect'));
      await mount(tester, GoogleCalendarScreen(launcher: (_) async => true));
      expect(find.text('Needs reconnecting'), findsOneWidget);
      expect(find.text('Reconnect Google Calendar'), findsOneWidget);
      expect(find.text('Save'), findsNothing);
    });

    testWidgets('disconnect asks first, then calls DELETE', (tester) async {
      var connected = true;
      signIn(() => status(connected: connected));
      await mount(tester, const GoogleCalendarScreen());
      await reveal(tester, 'Disconnect');
      await tester.tap(find.text('Disconnect'));
      await tester.pumpAndSettle();
      expect(find.text('Disconnect Google Calendar?'), findsOneWidget);
      connected = false;
      await tester.tap(find.widgetWithText(TextButton, 'Disconnect'));
      await settle(tester);
      expect(requests.where((r) => r.method == 'DELETE').single.url.path, '/businesses/$businessId/google-calendar');
      expect(find.text('Connect Google Calendar'), findsOneWidget);
    });
  });
}
