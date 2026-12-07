import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:scalivo_owner/api/api_client.dart';
import 'package:scalivo_owner/api/models.dart';
import 'package:scalivo_owner/screens/audit_screen.dart';
import 'package:scalivo_owner/screens/plan_screen.dart';
import 'package:scalivo_owner/state/auth_controller.dart';
import 'package:scalivo_owner/theme.dart';

/// Subscription plans in the owner app: the API contract, the 402 mapping, and
/// the screens that show the plan. The backend enforces every limit; these
/// tests cover what the owner sees.

Map<String, dynamic> limits({required bool pro}) => {
  'name': pro ? 'Pro' : 'Growth',
  'priceMonthlyMinor': pro ? 699900 : 399900,
  'priceYearlyMonthlyMinor': pro ? 599900 : 350000,
  'maxStaff': pro ? null : 5,
  'monthlyBookings': pro ? null : 600,
  'monthlyCampaignMessages': pro ? 1500 : 300,
  'features': {
    for (final key in [
      'sequences',
      'deposits',
      'dailyBriefing',
      'calendarFeed',
      'auditReport',
      'boost',
      'multiBranch',
    ])
      key: pro,
  },
};

Map<String, dynamic> summary({
  String? plan = 'growth',
  bool trial = false,
  bool over = false,
  int bookings = 12,
}) {
  final pro = plan != 'growth' || trial;
  return {
    'plan': plan,
    'effectivePlan': pro ? 'pro' : 'growth',
    'trialEndsAt': trial
        ? DateTime.now().toUtc().add(const Duration(days: 3, hours: 2)).toIso8601String()
        : null,
    'trialActive': trial,
    'limits': limits(pro: pro),
    'usage': {'month': '2026-12', 'bookings': bookings, 'campaignMessages': 40, 'activeStaff': 3},
    'overBookingAllowance': over,
  };
}

BusinessSummary business({String? plan}) => BusinessSummary(
  id: 'b1234567890abcdef1234567',
  name: 'Salon',
  category: 'salon',
  whatsappStatus: 'ready',
  whatsappIntent: 'live',
  plan: plan,
);

ApiClient apiReturning(int status, Object body) => ApiClient(
  baseUrl: 'http://api.test',
  client: MockClient((_) async => http.Response(jsonEncode(body), status)),
)..token = 'token';

void main() {
  group('PlanSummary contract', () {
    test('parses a Growth plan with limits and usage', () {
      final plan = PlanSummary.fromJson(summary());
      expect(plan.plan, 'growth');
      expect(plan.isPro, isFalse);
      expect(plan.limits.maxStaff, 5);
      expect(plan.limits.monthlyBookings, 600);
      expect(plan.includes('deposits'), isFalse);
      expect(plan.activeStaff, 3);
    });

    test('parses Pro limits as unlimited', () {
      final plan = PlanSummary.fromJson(summary(plan: 'pro'));
      expect(plan.isPro, isTrue);
      expect(plan.limits.maxStaff, isNull);
      expect(plan.limits.monthlyBookings, isNull);
      expect(plan.includes('deposits'), isTrue);
    });

    test('accepts a business that predates plans', () {
      final plan = PlanSummary.fromJson(summary(plan: null));
      expect(plan.plan, isNull);
      expect(plan.isPro, isTrue);
    });

    test('counts trial days rounded up and never negative', () {
      final plan = PlanSummary.fromJson(summary(trial: true));
      expect(plan.trialDaysLeft(), 4);
      expect(plan.trialDaysLeft(DateTime.now().add(const Duration(days: 30))), 0);
      expect(PlanSummary.fromJson(summary()).trialDaysLeft(), 0);
    });

    test('reads an unknown feature as off and keeps it', () {
      final json = summary();
      (json['limits'] as Map<String, dynamic>)['features'] = {'newThing': true};
      final plan = PlanSummary.fromJson(json);
      expect(plan.includes('newThing'), isTrue);
      expect(plan.includes('deposits'), isFalse);
    });

    test('rejects malformed data instead of showing it', () {
      expect(() => PlanSummary.fromJson({...summary(), 'effectivePlan': 'gold'}), throwsFormatException);
      expect(() => PlanSummary.fromJson({...summary(), 'trialActive': 'yes'}), throwsFormatException);
      final negative = summary();
      (negative['usage'] as Map<String, dynamic>)['bookings'] = -1;
      expect(() => PlanSummary.fromJson(negative), throwsFormatException);
    });
  });

  group('API client', () {
    test('fetches the plan from /businesses/:id/plan', () async {
      late Uri seen;
      final api = ApiClient(
        baseUrl: 'http://api.test',
        client: MockClient((request) async {
          seen = request.url;
          return http.Response(jsonEncode(summary()), 200);
        }),
      )..token = 'token';
      final plan = await api.plan('b1234567890abcdef1234567');
      expect(seen.path, '/businesses/b1234567890abcdef1234567/plan');
      expect(plan.limits.name, 'Growth');
    });

    test('maps 402 to planRequired with the server\'s wording', () async {
      final api = apiReturning(402, {
        'error': 'Your plan includes up to 5 active staff. Upgrade to Pro for unlimited staff.',
        'reason': 'plan_limit',
        'limit': 'staff',
        'requiredPlan': 'pro',
      });
      await expectLater(
        api.saveStaff('b1234567890abcdef1234567', name: 'Six', serviceIds: const [], workingHours: const []),
        throwsA(
          isA<ApiException>()
              .having((e) => e.kind, 'kind', ApiErrorKind.planRequired)
              .having((e) => e.message, 'message', contains('up to 5 active staff')),
        ),
      );
    });

    test('maps a 402 PDF download to planRequired, not a generic failure', () async {
      final api = apiReturning(402, {'error': 'nope', 'reason': 'plan_required'});
      await expectLater(
        api.auditPdf('b1234567890abcdef1234567', DateTime(2026, 11), DateTime(2026, 11, 30)),
        throwsA(isA<ApiException>().having((e) => e.kind, 'kind', ApiErrorKind.planRequired)),
      );
    });

    test('keeps the plan when refreshing WhatsApp status', () async {
      final api = apiReturning(200, {'status': 'ready', 'intent': 'live'});
      final refreshed = await api.whatsappState('b1234567890abcdef1234567', business(plan: 'growth'));
      expect(refreshed.plan, 'growth');
      expect(refreshed.isPro, isFalse);
    });
  });

  group('BusinessSummary plan', () {
    test('reads plan and trial from /auth/me', () {
      final parsed = BusinessSummary.fromJson({
        'id': 'b1',
        'name': 'Salon',
        'plan': 'growth',
        'trialEndsAt': '2026-12-19T10:00:00.000Z',
        'whatsapp': {'status': 'ready', 'intent': 'live'},
      });
      expect(parsed.plan, 'growth');
      expect(parsed.isPro, isFalse);
      expect(parsed.trialEndsAt, DateTime.utc(2026, 12, 19, 10));
    });

    test('treats a missing plan as Pro (older backend, or a business from before plans)', () {
      expect(BusinessSummary.fromJson({'id': 'b1'}).isPro, isTrue);
      expect(business().isPro, isTrue);
      expect(business(plan: 'pro').isPro, isTrue);
    });
  });

  group('screens', () {
    late AuthController auth;

    void signIn(ApiClient api, {String? plan}) {
      auth = AuthController(api: api)
        ..status = AuthStatus.signedIn
        ..me = Me(name: 'Owner', email: 'owner@example.test', businesses: [business(plan: plan)]);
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

    testWidgets('plan screen on Growth: price, usage, locked features, upgrade email', (tester) async {
      signIn(apiReturning(200, summary()), plan: 'growth');
      Uri? opened;
      await mount(tester, PlanScreen(launcher: (uri) async {
        opened = uri;
        return true;
      }));

      expect(find.text('Growth'), findsOneWidget);
      expect(find.textContaining('/month billed yearly'), findsOneWidget);
      expect(find.text('3 of 5'), findsOneWidget);
      expect(find.text('12 of 600'), findsOneWidget);
      expect(find.text('Deposits (Pro)'), findsOneWidget);

      await tester.tap(find.text('Upgrade to Pro'));
      await tester.pump();
      expect(opened?.scheme, 'mailto');
      expect(opened?.path, 'hello@scalivo.app');
      expect(Uri.decodeComponent(opened!.query), contains('Upgrade Salon to Pro'));
    });

    testWidgets('plan screen during a trial offers Keep Pro and counts the days', (tester) async {
      signIn(apiReturning(200, summary(trial: true)), plan: 'pro');
      await mount(tester, const PlanScreen());
      expect(find.text('Pro (trial)'), findsOneWidget);
      expect(find.textContaining('4 days left'), findsOneWidget);
      expect(find.text('Keep Pro'), findsOneWidget);
      expect(find.text('Upgrade to Pro'), findsNothing);
      expect(find.text('Deposits'), findsOneWidget);
    });

    testWidgets('plan screen on paid Pro shows no upgrade button', (tester) async {
      signIn(apiReturning(200, summary(plan: 'pro')), plan: 'pro');
      await mount(tester, const PlanScreen());
      expect(find.text('Upgrade to Pro'), findsNothing);
      expect(find.text('Keep Pro'), findsNothing);
      expect(find.text('3 (unlimited)'), findsOneWidget);
    });

    testWidgets('plan screen warns past the booking allowance, without alarming about customers', (tester) async {
      signIn(apiReturning(200, summary(over: true, bookings: 640)), plan: 'growth');
      await mount(tester, const PlanScreen());
      expect(find.text('640 of 600'), findsOneWidget);
      expect(find.textContaining('Customers can still book as normal'), findsOneWidget);
    });

    testWidgets('plan screen shows a retry when the plan cannot load', (tester) async {
      signIn(apiReturning(500, {'error': 'internal secret'}), plan: 'growth');
      await mount(tester, const PlanScreen());
      expect(find.text('Try again'), findsOneWidget);
      expect(find.textContaining('internal secret'), findsNothing);
    });

    testWidgets('audit screen on Growth points to the plan instead of a PDF button', (tester) async {
      signIn(apiReturning(500, {'error': 'x'}), plan: 'growth');
      await mount(tester, const AuditScreen());
      expect(find.text('PDF export is on Pro'), findsOneWidget);
      expect(find.text('Download PDF'), findsNothing);
    });

    testWidgets('audit screen on Pro keeps the PDF button', (tester) async {
      signIn(apiReturning(500, {'error': 'x'}), plan: 'pro');
      await mount(tester, const AuditScreen());
      expect(find.text('Download PDF'), findsOneWidget);
      expect(find.text('PDF export is on Pro'), findsNothing);
    });

    testWidgets('the Pro badge opens the plan screen', (tester) async {
      signIn(apiReturning(200, summary()), plan: 'growth');
      await mount(tester, const Scaffold(body: Center(child: ProBadge())));
      await tester.tap(find.text('PRO'));
      await tester.pump();
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
      await tester.pumpAndSettle();
      expect(find.byType(PlanScreen), findsOneWidget);
    });
  });
}
