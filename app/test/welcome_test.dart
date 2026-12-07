import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:provider/provider.dart';
import 'package:scalivo_owner/api/api_client.dart';
import 'package:scalivo_owner/screens/login_screen.dart';
import 'package:scalivo_owner/screens/register_screen.dart';
import 'package:scalivo_owner/screens/welcome_screen.dart';
import 'package:scalivo_owner/state/auth_controller.dart';
import 'package:scalivo_owner/theme.dart';

/// The signed-out welcome: a preview of the app, then the form as a sheet.
void main() {
  setUpAll(() async {
    final fonts = FontLoader('Poppins');
    for (final weight in ['Regular', 'Medium', 'SemiBold', 'Bold']) {
      fonts.addFont(rootBundle.load('assets/fonts/Poppins-$weight.ttf'));
    }
    await fonts.load();
  });

  Future<AuthController> mount(WidgetTester tester, {Size size = const Size(390, 844), double scale = 1}) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    final auth = AuthController(api: ApiClient(baseUrl: 'http://api.test'))..status = AuthStatus.signedOut;
    addTearDown(auth.dispose);
    await tester.pumpWidget(ChangeNotifierProvider.value(
      value: auth,
      child: MaterialApp(
        theme: buildScalivoTheme(),
        builder: (context, child) => MediaQuery(
          data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(scale), disableAnimations: true),
          child: child!,
        ),
        home: const WelcomeScreen(),
      ),
    ));
    await tester.pumpAndSettle();
    return auth;
  }

  testWidgets('shows the brand, one line about Scalivo, and both choices', (tester) async {
    await mount(tester);
    expect(find.text('Sign in'), findsOneWidget);
    expect(find.text('Create an account'), findsOneWidget);
    expect(find.textContaining('salon or clinic'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('Sign in opens the form, and back returns to the welcome', (tester) async {
    await mount(tester);
    await tester.tap(find.text('Sign in'));
    await tester.pumpAndSettle();
    expect(find.byType(LoginScreen), findsOneWidget);
    expect(find.text('Welcome back'), findsOneWidget);
    expect(find.bySemanticsLabel(RegExp('Customer reviews from across Pakistan')), findsOneWidget);
    await tester.tap(find.byTooltip('Back'));
    await tester.pumpAndSettle();
    expect(find.byType(LoginScreen), findsNothing);
    expect(find.text('Create an account'), findsOneWidget);
  });

  testWidgets('Create an account opens sign-up with sign-in underneath', (tester) async {
    await mount(tester);
    await tester.tap(find.text('Create an account'));
    await tester.pumpAndSettle();
    expect(find.byType(RegisterScreen), findsOneWidget);
    Navigator.of(tester.element(find.byType(RegisterScreen))).pop();
    await tester.pumpAndSettle();
    expect(find.byType(LoginScreen), findsOneWidget);
  });

  testWidgets('fits a small phone at double text', (tester) async {
    await mount(tester, size: const Size(320, 568), scale: 2);
    await tester.scrollUntilVisible(find.text('Create an account'), 120);
    expect(find.text('Create an account').hitTestable(), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
