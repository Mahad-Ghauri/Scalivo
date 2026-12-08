import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:scalivo_owner/api/api_client.dart';
import 'package:scalivo_owner/api/models.dart';
import 'package:scalivo_owner/screens/expenses_screen.dart';
import 'package:scalivo_owner/state/auth_controller.dart';
import 'package:scalivo_owner/theme.dart';
import 'package:scalivo_owner/widgets/profit_card.dart';

const _id = 'aaaaaaaaaaaaaaaaaaaaaaaa';

Map<String, dynamic> expense({
  String id = _id,
  String category = 'rent',
  int amount = 8000000,
  bool recurring = true,
}) => {
  'id': id,
  'category': category,
  'amountMinor': amount,
  'date': '2026-01-31',
  'occursOn': '2026-02-28',
  'note': 'Shop rent',
  'recurring': recurring,
  'endMonth': null,
  'createdAt': '2026-01-31T10:00:00.000Z',
};

Map<String, dynamic> profit(String month, {int revenue = 1000000, int spent = 1250000}) => {
  'month': month,
  'revenueMinor': revenue,
  'expensesMinor': spent,
  'profitMinor': revenue - spent,
  'marginRate': revenue == 0 ? null : (revenue - spent) / revenue,
  'byCategory': [
    {'category': 'rent', 'amountMinor': 1000000},
    {'category': 'supplies', 'amountMinor': 250000},
  ],
  'trend': [
    {'month': '2026-01', 'revenueMinor': 0, 'expensesMinor': 0, 'profitMinor': 0},
    {'month': '2026-02', 'revenueMinor': 900000, 'expensesMinor': 300000, 'profitMinor': 600000},
    {'month': month, 'revenueMinor': revenue, 'expensesMinor': spent, 'profitMinor': revenue - spent},
  ],
};

void main() {
  late List<http.Request> requests;
  late ApiClient api;
  late AuthController auth;

  setUp(() {
    requests = [];
    api = ApiClient(
      client: MockClient((request) async {
        requests.add(request);
        final path = request.url.path;
        if (path.endsWith('/analytics/profit')) {
          final month = request.url.queryParameters['month'] ?? '2026-03';
          return http.Response(jsonEncode(profit(month)), 200);
        }
        if (path.endsWith('/expenses') && request.method == 'GET') {
          return http.Response(
            jsonEncode({
              'month': request.url.queryParameters['month'],
              'expenses': [expense(), expense(id: 'b' * 24, category: 'supplies', amount: 12550, recurring: false)],
              'totalMinor': 8012550,
              'page': 1,
              'pageSize': 50,
              'total': 2,
            }),
            200,
          );
        }
        if (request.method == 'DELETE') return http.Response('', 204);
        if (path.contains('/expenses')) {
          final body = jsonDecode(request.body) as Map<String, dynamic>;
          if (body['amountMinor'] == 99900) {
            return http.Response(
              jsonEncode({'error': 'invalid expense', 'fields': {'amountMinor': 'That amount is too large'}}),
              400,
            );
          }
          return http.Response(jsonEncode({'expense': {...expense(), ...body, 'id': _id}}), 201);
        }
        return http.Response('{}', 404);
      }),
    )..token = 'test-token';
    auth = AuthController(api: api)
      ..status = AuthStatus.signedIn
      ..me = const Me(
        name: 'Owner',
        email: 'owner@example.test',
        businesses: [
          BusinessSummary(
            id: 'business',
            name: 'Salon',
            category: 'salon',
            whatsappStatus: 'ready',
            whatsappIntent: 'live',
          ),
        ],
      );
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

  List<http.Request> writes() => requests.where((r) => r.method != 'GET').toList();

  test('rupees parse to paisa and back', () {
    expect(parseRupeesToMinor('25,000'), 2500000);
    expect(parseRupeesToMinor('125.5'), 12550);
    expect(parseRupeesToMinor('125.05'), 12505);
    expect(parseRupeesToMinor('0'), isNull);
    expect(parseRupeesToMinor('-5'), isNull);
    expect(parseRupeesToMinor('1.234'), isNull);
    expect(parseRupeesToMinor('abc'), isNull);
    expect(minorToRupeesInput(12550), '125.50');
    expect(minorToRupeesInput(2500000), '25000');
  });

  test('profit parses a loss', () async {
    final report = await api.profit('business', month: '2026-03', months: 3);
    expect(report.profitMinor, -250000);
    expect(report.marginRate, closeTo(-0.25, 0.0001));
    expect(report.trend, hasLength(3));
    expect(requests.single.url.queryParameters, {'month': '2026-03', 'months': '3'});
    expect(() => api.profit('business', months: 13), throwsA(isA<ApiException>()));
    expect(() => api.expenses('business', month: '2026-13'), throwsA(isA<ApiException>()));
  });

  testWidgets('expense sheet sends paisa, the category and the monthly flag', (tester) async {
    await mount(
      tester,
      Scaffold(
        body: ExpenseSheet(api: api, businessId: 'business', initialDate: DateTime(2026, 3, 5)),
      ),
    );
    await tester.tap(find.text('Save expense'));
    await tester.pumpAndSettle();
    expect(find.text('Enter an amount in rupees, above zero'), findsOneWidget);
    expect(writes(), isEmpty);

    await tester.tap(find.text('Rent'));
    await tester.enterText(find.byType(TextField).first, '25,000');
    await tester.tap(find.text('Repeats every month'));
    await tester.pumpAndSettle();
    expect(find.text('Still running'), findsOneWidget);
    await tester.ensureVisible(find.text('Save expense'));
    await tester.tap(find.text('Save expense'));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pumpAndSettle();

    final sent = jsonDecode(writes().single.body) as Map<String, dynamic>;
    expect(writes().single.method, 'POST');
    expect(sent, {
      'category': 'rent',
      'amountMinor': 2500000,
      'date': '2026-03-05',
      'note': '',
      'recurring': true,
      'endMonth': null,
    });
  });

  testWidgets('expense sheet shows the server field error', (tester) async {
    await mount(
      tester,
      Scaffold(
        body: ExpenseSheet(api: api, businessId: 'business', initialDate: DateTime(2026, 3, 5)),
      ),
    );
    await tester.enterText(find.byType(TextField).first, '999');
    await tester.ensureVisible(find.text('Save expense'));
    await tester.tap(find.text('Save expense'));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pumpAndSettle();
    expect(find.text('That amount is too large'), findsOneWidget);
  });

  testWidgets('expenses screen lists the month and edits with delete', (tester) async {
    await mount(tester, const ExpensesScreen(initialMonth: '2026-02'));
    expect(find.text('February 2026'), findsOneWidget);
    expect(find.text('Rs 80,126'), findsOneWidget);
    expect(find.text('Products & supplies'), findsOneWidget);
    expect(find.textContaining('Every month'), findsOneWidget);

    await tester.tap(find.byTooltip('Previous month'));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pumpAndSettle();
    expect(requests.last.url.queryParameters['month'], '2026-01');

    await tester.tap(find.text('Rent').first);
    await tester.pumpAndSettle();
    expect(find.text('Edit expense'), findsOneWidget);
    expect(find.text('80000'), findsOneWidget);
    await tester.ensureVisible(find.text('Delete expense'));
    await tester.tap(find.text('Delete expense'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Delete'));
    // The delete, then the reload it triggers.
    for (var i = 0; i < 3; i++) {
      await tester.pump();
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    }
    await tester.pumpAndSettle();
    expect(writes().single.method, 'DELETE');
    expect(writes().single.url.path, '/businesses/business/expenses/$_id');
  });

  testWidgets('profit card shows a loss, the categories and steps months', (tester) async {
    await mount(
      tester,
      Scaffold(
        body: ListView(
          children: [ProfitCard(api: api, businessId: 'business', timezone: 'Asia/Karachi')],
        ),
      ),
    );
    final total = tester.widget<Text>(find.byKey(const ValueKey('profit-total')));
    expect(total.data, '-Rs 2,500');
    expect(total.style?.color, Sc.dangerText);
    expect(find.text('-25% of revenue kept'), findsOneWidget);
    expect(find.text('Products & supplies'), findsOneWidget);
    expect(find.text('Feb'), findsOneWidget);

    final shown = requests.last.url.queryParameters['month']!;
    await tester.tap(find.byTooltip('Previous month'));
    await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
    await tester.pumpAndSettle();
    expect(requests.last.url.queryParameters['month'], shiftMonth(shown, -1));
  });

  testWidgets('large text: sheet and profit card do not overflow', (tester) async {
    await mount(
      tester,
      Scaffold(
        body: ListView(
          children: [
            ProfitCard(api: api, businessId: 'business', timezone: 'Asia/Karachi'),
            SizedBox(
              height: 1400,
              child: ExpenseSheet(api: api, businessId: 'business', initialDate: DateTime(2026, 3, 5)),
            ),
          ],
        ),
      ),
      largeText: true,
    );
    expect(tester.takeException(), isNull);
  });
}
