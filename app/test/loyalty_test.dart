import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:scalivo_owner/api/api_client.dart';
import 'package:scalivo_owner/api/models.dart';
import 'package:scalivo_owner/screens/client_profile_screen.dart';
import 'package:scalivo_owner/screens/loyalty_screen.dart';
import 'package:scalivo_owner/state/auth_controller.dart';
import 'package:scalivo_owner/theme.dart';

/// Loyalty rewards (3.5): the owner's rewards editor and the points section of
/// a client's profile, including that only the owner sees the controls.

const _client = 'cccccccccccccccccccccccc';
const _facial = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const _spa = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const _redemption = 'dddddddddddddddddddddddd';

Map<String, dynamic> reward(String id, String name, int cost, {bool active = true, bool? affordable}) => {
  'id': id,
  'name': name,
  'pointsCost': cost,
  'description': id == _facial ? 'Any 60-minute facial' : null,
  'active': active,
  'affordable': ?affordable,
};

Map<String, dynamic> loyalty({int redeemed = 0, bool undone = false}) {
  final balance = 80 - redeemed;
  return {
    'pointsPer100': 1,
    'earned': 80,
    'redeemed': redeemed,
    'balance': balance,
    'rewards': [
      reward(_facial, 'Free facial', 50, affordable: balance >= 50),
      reward(_spa, 'Spa day', 200, affordable: false),
    ],
    'redemptions': [
      if (redeemed > 0 || undone)
        {
          'id': _redemption,
          'rewardId': _facial,
          'rewardName': 'Free facial',
          'points': 50,
          'bookingId': null,
          'redeemedAt': '2026-12-08T10:00:00.000Z',
          'undoneAt': undone ? '2026-12-08T10:05:00.000Z' : null,
          'undoable': !undone,
        },
    ],
  };
}

void main() {
  late List<http.Request> requests;
  late AuthController auth;
  late Map<String, dynamic> settings;
  late Map<String, dynamic> clientLoyalty;

  AuthController authFor(String role) {
    final api = ApiClient(
      client: MockClient((request) async {
        requests.add(request);
        final path = request.url.path;
        if (path.endsWith('/clients/$_client/loyalty')) {
          return http.Response(jsonEncode(clientLoyalty), 200);
        }
        if (path.endsWith('/loyalty') && request.method == 'GET') {
          return http.Response(jsonEncode(settings), 200);
        }
        if (path.endsWith('/loyalty') && request.method == 'PATCH') {
          final body = jsonDecode(request.body) as Map<String, dynamic>;
          settings = {...settings, 'pointsPer100': body['pointsPer100']};
          return http.Response(jsonEncode(settings), 200);
        }
        if (path.endsWith('/loyalty/rewards') && request.method == 'POST') {
          final body = jsonDecode(request.body) as Map<String, dynamic>;
          final created = {...reward('e' * 24, '', 1), ...body};
          settings = {
            ...settings,
            'rewards': [...settings['rewards'] as List, created],
          };
          return http.Response(jsonEncode(created), 201);
        }
        if (path.contains('/loyalty/rewards/') && request.method == 'DELETE') {
          return http.Response('', 204);
        }
        if (path.endsWith('/loyalty/redemptions') && request.method == 'POST') {
          clientLoyalty = loyalty(redeemed: 50);
          return http.Response(jsonEncode({'redemption': {}, 'loyalty': clientLoyalty}), 201);
        }
        if (path.endsWith('/loyalty/redemptions/$_redemption') && request.method == 'DELETE') {
          clientLoyalty = loyalty(undone: true);
          return http.Response(jsonEncode({'loyalty': clientLoyalty}), 200);
        }
        if (path.endsWith('/clients/$_client')) {
          return http.Response(
            jsonEncode({
              'profile': {'clientId': _client, 'displayName': 'Ayesha Malik', 'totalVisits': 4, 'lifetimeSpendMinor': 800000, 'tags': []},
              'history': [],
            }),
            200,
          );
        }
        return http.Response('{}', 404);
      }),
    )..token = 'test-token';
    return AuthController(api: api)
      ..status = AuthStatus.signedIn
      ..me = Me(
        name: 'Owner',
        email: 'owner@example.test',
        role: role,
        businesses: const [
          BusinessSummary(id: 'business', name: 'Salon', category: 'salon', whatsappStatus: 'ready', whatsappIntent: 'live'),
        ],
      );
  }

  setUp(() {
    requests = [];
    settings = {
      'pointsPer100': 1,
      'rewards': [reward(_facial, 'Free facial', 50), reward(_spa, 'Spa day', 200, active: false)],
    };
    clientLoyalty = loyalty();
    auth = authFor('owner');
  });
  tearDown(() => auth.dispose());

  Future<void> mount(WidgetTester tester, Widget home, {bool largeText = false}) async {
    await tester.pumpWidget(
      ChangeNotifierProvider.value(
        value: auth,
        child: MaterialApp(
          theme: buildScalivoTheme(),
          home: home,
          builder: largeText
              ? (context, child) => MediaQuery(
                  data: MediaQuery.of(context).copyWith(textScaler: const TextScaler.linear(2)),
                  child: child!,
                )
              : null,
        ),
      ),
    );
    await tester.pump();
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pumpAndSettle();
  }

  /// Saves can chain a second request (save, close the sheet, reload).
  Future<void> settle(WidgetTester tester) async {
    for (var i = 0; i < 3; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
      await tester.pump(const Duration(milliseconds: 400));
    }
    await tester.pumpAndSettle();
  }

  List<http.Request> writes() => requests.where((r) => r.method != 'GET').toList();

  testWidgets('the owner sees the rewards and adds one', (tester) async {
    await mount(tester, const LoyaltyScreen());
    expect(find.text('Free facial'), findsOneWidget);
    expect(find.text('Any 60-minute facial'), findsOneWidget);
    expect(find.text('Spa day (off)'), findsOneWidget);
    expect(find.text('50 pts'), findsOneWidget);

    await tester.tap(find.text('Add reward'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Save reward'));
    await tester.pumpAndSettle();
    expect(find.text('Give the reward a name'), findsOneWidget);
    expect(writes(), isEmpty);

    await tester.enterText(find.byType(TextField).at(1), 'Manicure');
    await tester.enterText(find.byType(TextField).at(2), '120');
    await tester.tap(find.text('Save reward'));
    await settle(tester);
    final post = writes().single;
    expect(post.method, 'POST');
    expect(jsonDecode(post.body), {'name': 'Manicure', 'pointsCost': 120, 'description': null, 'active': true});
    expect(find.text('Manicure'), findsOneWidget);
  });

  testWidgets('the owner changes the points rate', (tester) async {
    await mount(tester, const LoyaltyScreen());
    expect(find.text('Save rate'), findsNothing);
    await tester.enterText(find.byType(TextField).first, '3');
    await tester.pump();
    await tester.tap(find.text('Save rate'));
    await settle(tester);
    expect(jsonDecode(writes().single.body), {'pointsPer100': 3});
    expect(find.text('Save rate'), findsNothing);
  });

  testWidgets('anyone but the owner sees the setup read-only', (tester) async {
    auth.dispose();
    auth = authFor('staff');
    await mount(tester, const LoyaltyScreen());
    expect(find.text('Only the business owner can change loyalty rewards.'), findsOneWidget);
    expect(find.text('1 point for every Rs 100 spent'), findsOneWidget);
    expect(find.text('Add reward'), findsNothing);
    await tester.tap(find.text('Free facial'));
    await tester.pumpAndSettle();
    expect(find.text('Edit reward'), findsNothing);
  });

  testWidgets('the client profile shows points and redeems at the visit, with undo', (tester) async {
    await mount(tester, const ClientProfileScreen(clientId: _client));
    await tester.scrollUntilVisible(find.text('Loyalty'), 120, scrollable: find.byType(Scrollable).first);
    expect(find.text('80 earned · 0 redeemed'), findsOneWidget);
    expect(find.text('120 to go for Spa day'), findsOneWidget);
    expect(find.text('Redeem'), findsOneWidget);

    await tester.ensureVisible(find.text('Redeem'));
    await tester.tap(find.text('Redeem'));
    await tester.pumpAndSettle();
    expect(find.text('Redeem Free facial?'), findsOneWidget);
    await tester.tap(find.text('Redeem').last);
    await settle(tester);
    expect(jsonDecode(writes().single.body), {'rewardId': _facial});
    expect(find.text('80 earned · 50 redeemed'), findsOneWidget);
    expect(find.text('Redeem'), findsNothing);

    await tester.ensureVisible(find.text('Undo'));
    await tester.tap(find.text('Undo'));
    await settle(tester);
    expect(writes().last.method, 'DELETE');
    expect(writes().last.url.path, endsWith('/loyalty/redemptions/$_redemption'));
    expect(find.text('Undo'), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('non-owners see points on the profile but no Redeem', (tester) async {
    auth.dispose();
    auth = authFor('staff');
    await mount(tester, const ClientProfileScreen(clientId: _client));
    await tester.scrollUntilVisible(find.text('Loyalty'), 120, scrollable: find.byType(Scrollable).first);
    expect(find.text('Earned'), findsOneWidget);
    expect(find.text('Redeem'), findsNothing);
  });

  testWidgets('the loyalty screens hold together at double text size', (tester) async {
    await mount(tester, const LoyaltyScreen(), largeText: true);
    expect(tester.takeException(), isNull);
    await mount(tester, const ClientProfileScreen(clientId: _client), largeText: true);
    await tester.scrollUntilVisible(find.text('Loyalty'), 120, scrollable: find.byType(Scrollable).first);
    expect(tester.takeException(), isNull);
  });
}
