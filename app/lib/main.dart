import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import 'notifications/reminder_coordinator.dart';
import 'push/push_service.dart';
import 'screens/home_screen.dart';
import 'screens/welcome_screen.dart';
import 'screens/qr_screen.dart';
import 'screens/appointments_screen.dart';
import 'screens/follow_ups_screen.dart';
import 'screens/briefings_screen.dart';
import 'screens/plan_screen.dart';
import 'screens/business_profile_screen.dart';
import 'screens/client_profile_screen.dart';
import 'screens/photos_screen.dart';
import 'screens/reviews_screen.dart';
import 'screens/splash_screen.dart';
import 'state/auth_controller.dart';
import 'state/home_navigation.dart';
import 'theme.dart';

/// Held at the top so a notification tap can navigate without a BuildContext —
/// the push arrives from outside the widget tree.
final navigatorKey = GlobalKey<NavigatorState>();

void main() {
  WidgetsFlutterBinding.ensureInitialized();

  // The hero is dark on every screen, so the OS status bar icons must be light.
  SystemChrome.setSystemUIOverlayStyle(
    const SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      statusBarIconBrightness: Brightness.light,
      statusBarBrightness: Brightness.dark,
    ),
  );

  runApp(const ScalivoOwnerApp());
}

class ScalivoOwnerApp extends StatelessWidget {
  const ScalivoOwnerApp({super.key, this.auth, this.push});
  final AuthController? auth;
  final PushService? push;

  @override
  Widget build(BuildContext context) {
    return MultiProvider(
      providers: [
        ChangeNotifierProvider(create: (_) => (auth ?? AuthController())..restore()),
        ChangeNotifierProvider(create: (_) => HomeNavigation()),
      ],
      child: MaterialApp(
        title: 'Scalivo',
        debugShowCheckedModeBanner: false,
        navigatorKey: navigatorKey,
        theme: buildScalivoTheme(),
        // Device reminders are the real app's; tests that bring their own push
        // service leave the phone's notification store alone.
        home: _Root(push: push ?? PushService(), deviceReminders: push == null),
      ),
    );
  }
}

/// Auth decides the screen, not imperative navigation.
///
/// A token expiring mid-session must land the owner on Login from wherever they
/// were, and a `pushReplacement` scattered across five screens is how that gets
/// missed on the sixth.
class _Root extends StatefulWidget {
  const _Root({required this.push, this.deviceReminders = false});
  final PushService push;

  /// Schedule appointment reminders, the morning list and the end-of-day
  /// nudge on this phone (notifications/reminder_coordinator.dart).
  final bool deviceReminders;

  @override
  State<_Root> createState() => _RootState();
}

class _RootState extends State<_Root> {
  late final AuthController _auth;
  late final PushService _push;
  ReminderCoordinator? _reminders;
  String? _pendingRoute;
  String? _lastBusinessId;
  AuthStatus? _lastStatus;

  /// The opening logo has played, once per launch.
  bool _opened = false;

  @override
  void initState() {
    super.initState();

    _push = widget.push;
    _push.ensureChannels();

    // A Session Health notification must open the QR screen directly. Landing
    // on Home and making a worried owner hunt for the fix wastes the minutes
    // the alert bought.
    _auth = context.read<AuthController>();
    _lastBusinessId = _auth.business?.id;
    _lastStatus = _auth.status;
    _auth.addListener(_authChanged);
    _push.onNotificationTap(_onNotificationTap);
    if (widget.deviceReminders) {
      _reminders = ReminderCoordinator.attach(auth: _auth, api: _auth.api, pushEvents: PushService.foregroundData);
    }
  }

  void _onNotificationTap(String route) {
    if (!mounted) return;
    // Pushes and local reminders alike: only allow-listed screens, only
    // well-formed ids. Anything else is ignored.
    final PushTarget? target;
    try {
      target = PushTarget.parse(route);
    } on FormatException {
      return;
    }
    if (target == null) return;
    if (_auth.status == AuthStatus.signedOut) return;
    // A cold-start tap may arrive before stored-token validation completes.
    _pendingRoute = target.toRoute();
    _openPendingRoute();
  }

  void _openPendingRoute() {
    if (_auth.status != AuthStatus.signedIn || _auth.business == null || _pendingRoute == null) return;
    final target = PushTarget.parse(_pendingRoute!);
    _pendingRoute = null;
    if (target == null) return;
    final businessId = target.businessId;
    if (businessId != null) {
      if (_auth.me?.businesses.any((b) => b.id == businessId) != true) return;
      _auth.selectBusiness(businessId);
    }
    final navigation = context.read<HomeNavigation>();
    final targetBusinessId = _auth.business!.id;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || _auth.status != AuthStatus.signedIn || _auth.business?.id != targetBusinessId) return;
      // Destinations that are home tabs: back to the home screen, then the tab.
      final tab = switch (target.path) {
        '/appointment' => HomeTab.calendar,
        // The setup checklist is a card on Today.
        '/setup' => HomeTab.today,
        '/grow' => HomeTab.grow,
        _ => null,
      };
      if (tab != null) {
        navigatorKey.currentState?.popUntil((route) => route.isFirst);
        if (target.path == '/appointment') {
          navigation.openAppointment(AppointmentRequest(bookingId: target.bookingId!, at: target.at!));
        } else {
          navigation.selectTab(tab);
        }
        return;
      }
      navigatorKey.currentState?.push(MaterialPageRoute<void>(
        builder: (_) => switch (target.path) {
          '/qr' => const QrScreen(),
          '/appointments' => const AppointmentsScreen(),
          // A lapsed follow-up's push: straight to the people to call.
          '/follow-ups' => const FollowUpsScreen(initialFilter: 'lapsed'),
          // A renewal reminder: the plan, what it costs and how to pay.
          '/plan' => const PlanScreen(),
          // A customer asking for help: their profile, with call and WhatsApp.
          '/client' => ClientProfileScreen(clientId: target.clientId!),
          '/reviews' => const ReviewsScreen(),
          // A listing notice from Scalivo.
          '/profile' => const BusinessProfileScreen(),
          // An image taken down by Scalivo.
          '/photos' => const PhotosScreen(),
          // A briefing notification: the receipt says it was opened from it.
          _ => BriefingsScreen(fromPush: true, pushBriefingId: target.briefingId),
        },
      ));
    });
    // A post-frame callback does not ask for a frame. On an idle screen a
    // notification tapped while the app is open would otherwise wait for
    // something else to repaint before it navigated.
    WidgetsBinding.instance.ensureVisualUpdate();
  }

  void _authChanged() {
    final status = context.read<AuthController>().status;
    // Only a real sign-out clears the stack. A rejected sign-in also reports
    // signed out, and must leave the sign-in form open with its error.
    if (status == AuthStatus.signedOut && _lastStatus != AuthStatus.signedOut) {
      _pendingRoute = null;
      context.read<HomeNavigation>().clear();
      navigatorKey.currentState?.popUntil((route) => route.isFirst);
    }
    _lastStatus = status;
    if (_lastBusinessId != _auth.business?.id) {
      _lastBusinessId = _auth.business?.id;
      navigatorKey.currentState?.popUntil((route) => route.isFirst);
    }
    _openPendingRoute();
  }

  @override
  void dispose() {
    _auth.removeListener(_authChanged);
    _reminders?.dispose();
    _push.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final status = context.select<AuthController, AuthStatus>((a) => a.status);
    final checking = status == AuthStatus.unknown;
    final error = context.select<AuthController, String?>((a) => checking ? a.error?.message : null);
    final opening = checking || !(_opened || MediaQuery.disableAnimationsOf(context));

    return Stack(fit: StackFit.expand, children: [
      // Built under the opening logo, so the day's bookings load while it plays.
      if (status == AuthStatus.signedIn) const HomeScreen(),
      if (status == AuthStatus.signedOut && !opening) const WelcomeScreen(),
      AnimatedSwitcher(
        duration: const Duration(milliseconds: 250),
        child: opening ? SplashScreen(
          waiting: checking && error == null,
          onDone: () => setState(() => _opened = true),
          error: error,
          onRetry: context.read<AuthController>().restore,
          onSignOut: context.read<AuthController>().logout,
        ) : null,
      ),
    ]);
  }
}
