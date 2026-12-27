import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:scalivo_owner/api/api_client.dart';
import 'package:scalivo_owner/main.dart';
import 'package:scalivo_owner/screens/home_screen.dart';
import 'package:scalivo_owner/screens/splash_screen.dart';
import 'package:scalivo_owner/screens/welcome_screen.dart';

import 'briefings_test.dart' show BriefingApi, FakeAuth, FakePush;

class SlowAuth extends FakeAuth {
  SlowAuth() : super(BriefingApi());
  int checks = 0;

  @override
  Future<void> restore() async {
    checks++;
    error = null;
    notifyListeners();
  }

  void fail() {
    error = const ApiException(ApiErrorKind.network, 'No internet connection.');
    notifyListeners();
  }
}

void main() {
  late SlowAuth auth;
  setUp(() => auth = SlowAuth());
  tearDown(() => auth.dispose());

  Future<void> launch(WidgetTester tester) => tester.pumpWidget(ScalivoOwnerApp(auth: auth, push: FakePush()));

  Future<void> fiveSeconds(WidgetTester tester) async {
    for (var i = 0; i < 50; i++) {
      await tester.pump(const Duration(milliseconds: 100));
    }
  }

  testWidgets('the logo turns while the session is checked, then gives way to Home', (tester) async {
    await launch(tester);
    await fiveSeconds(tester);
    expect(find.byType(SplashScreen), findsOneWidget);

    auth.signIn();
    await tester.pump();
    expect(find.byType(SplashScreen), findsOneWidget);
    expect(find.byType(HomeScreen), findsOneWidget, reason: 'Home loads under the logo');

    await tester.pumpAndSettle();
    expect(find.byType(SplashScreen), findsNothing);
    expect(find.byType(HomeScreen), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('a failed check says why, and Try again carries on', (tester) async {
    await launch(tester);
    auth.fail();
    await tester.pumpAndSettle();
    expect(find.text('No internet connection.'), findsOneWidget);
    expect(find.text('Sign out'), findsOneWidget);

    await tester.tap(find.text('Try again'));
    expect(auth.checks, 2);
    await fiveSeconds(tester);
    expect(find.text('No internet connection.'), findsNothing);
    expect(find.byType(SplashScreen), findsOneWidget);

    auth.signOut();
    await tester.pumpAndSettle();
    expect(find.byType(SplashScreen), findsNothing);
    expect(find.byType(WelcomeScreen), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('a phone set to reduce motion goes straight in', (tester) async {
    tester.platformDispatcher.accessibilityFeaturesTestValue = const FakeAccessibilityFeatures(disableAnimations: true);
    addTearDown(tester.platformDispatcher.clearAccessibilityFeaturesTestValue);
    await launch(tester);
    expect(find.byType(SplashScreen), findsOneWidget);

    auth.signIn();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.byType(SplashScreen), findsNothing);
    expect(find.byType(HomeScreen), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });
}
