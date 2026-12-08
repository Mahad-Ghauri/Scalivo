import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:provider/provider.dart';
import 'package:scalivo_owner/api/api_client.dart';
import 'package:scalivo_owner/api/models.dart';
import 'package:scalivo_owner/screens/analytics_screen.dart';
import 'package:scalivo_owner/screens/appointments_screen.dart';
import 'package:scalivo_owner/screens/audit_screen.dart';
import 'package:scalivo_owner/screens/briefings_screen.dart';
import 'package:scalivo_owner/screens/business_profile_screen.dart';
import 'package:scalivo_owner/screens/campaign_screen.dart';
import 'package:scalivo_owner/screens/client_import_screen.dart';
import 'package:scalivo_owner/screens/follow_ups_screen.dart';
import 'package:scalivo_owner/screens/grow_screen.dart';
import 'package:scalivo_owner/screens/photos_screen.dart';
import 'package:scalivo_owner/screens/plan_screen.dart';
import 'package:scalivo_owner/screens/poster_screen.dart';
import 'package:scalivo_owner/screens/reviews_screen.dart';
import 'package:scalivo_owner/screens/loyalty_screen.dart';
import 'package:scalivo_owner/screens/services_screen.dart';
import 'package:scalivo_owner/screens/staff_screen.dart';
import 'package:scalivo_owner/state/auth_controller.dart';
import 'package:scalivo_owner/theme.dart';


import 'mobile_design_test.dart' show fixtureAuth;

/// Every pushed screen, on a small phone (320 wide) with text at double size,
/// both when the server answers with nothing and when it fails. Nothing may
/// overflow, throw, or leave the owner without a way to retry.
AuthController failingAuth() => AuthController(
  api: ApiClient(client: MockClient((_) async => http.Response('{"error":"down"}', 500))),
)
  ..status = AuthStatus.signedIn
  ..me = const Me(name: 'Owner', email: 'owner@example.test', businesses: [
    BusinessSummary(id: 'test', name: 'The Courtyard Studio', category: 'salon',
      whatsappStatus: 'ready', whatsappIntent: 'live', plan: 'growth'),
  ]);

void main() {
  setUpAll(() async {
    final fonts = FontLoader('Poppins');
    for (final weight in ['Regular', 'Medium', 'SemiBold', 'Bold']) {
      fonts.addFont(rootBundle.load('assets/fonts/Poppins-$weight.ttf'));
    }
    await fonts.load();
  });

  final screens = <String, Widget Function()>{
    'Analytics': () => const AnalyticsScreen(),
    'Appointments': () => const AppointmentsScreen(),
    'Audit log': () => const AuditScreen(),
    'Briefings': () => const BriefingsScreen(),
    'Business profile': () => const BusinessProfileScreen(),
    'Campaigns': () => const CampaignScreen(),
    'Import': () => const ClientImportScreen(),
    'Follow-ups': () => const FollowUpsScreen(),
    'Loyalty rewards': () => const LoyaltyScreen(),
    'Booking link & listing': () => const GrowScreen(),
    'Photos': () => const PhotosScreen(),
    'Plan': () => const PlanScreen(),
    'Poster': () => const PosterScreen(name: 'The Courtyard Studio', link: 'https://wa.me/923001234567'),
    'Reviews': () => const ReviewsScreen(),
    'Services': () => const ServicesScreen(),
    'Staff': () => const StaffScreen(),
  };

  for (final entry in screens.entries) {
    for (final failing in [false, true]) {
      testWidgets('${entry.key} fits a small phone at double text${failing ? ' when the server fails' : ''}', (tester) async {
        final auth = failing ? failingAuth() : fixtureAuth();
        tester.view.physicalSize = const Size(320, 568);
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);
        await tester.pumpWidget(MaterialApp(
          theme: buildScalivoTheme(),
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context).copyWith(textScaler: const TextScaler.linear(2)),
            child: child!,
          ),
          home: ChangeNotifierProvider.value(value: auth, child: entry.value()),
        ));
        for (var i = 0; i < 4; i++) {
          await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 30)));
          await tester.pump(const Duration(milliseconds: 300));
        }
        expect(tester.takeException(), isNull);
        expect(find.byType(Scaffold), findsWidgets);
        if (failing && entry.key != 'Poster' && entry.key != 'Import') {
          expect(find.textContaining('Try again').evaluate().isNotEmpty ||
              find.textContaining('try again').evaluate().isNotEmpty ||
              find.textContaining('Retry').evaluate().isNotEmpty,
            isTrue, reason: '${entry.key} must offer a retry when loading fails');
        }
        auth.dispose();
      });
    }
  }
}
