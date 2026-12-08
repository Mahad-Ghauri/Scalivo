import 'dart:async';
import 'dart:ui' show ImageFilter;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../api/models.dart';
import '../format.dart';
import '../state/auth_controller.dart';
import '../state/calendar_controller.dart';
import '../state/clients_controller.dart';
import '../state/home_navigation.dart';
import '../theme.dart';
import '../widgets/session_pill.dart';
import '../widgets/sc_button.dart';
import '../widgets/sheet_scaffold.dart';
import '../widgets/today_hero.dart';
import 'booking_sheet.dart';
import 'inbox_screen.dart';
import 'qr_screen.dart';
import 'tabs/calendar_tab.dart';
import 'tabs/clients_tab.dart';
import 'tabs/grow_tab.dart';
import 'tabs/settings_tab.dart';
import 'tabs/today_tab.dart';
import 'walk_in_sheet.dart';

/// The four tabs, over one set of controllers.
///
/// Today and Calendar share a single CalendarController on purpose: they are the
/// same diary asked about different days, and two controllers would mean a
/// walk-in booked on one not appearing on the other until a refresh nobody
/// thinks to do.
///
/// The controllers live here rather than at the root of the app because they
/// need a businessId, and there isn't one until somebody has signed in. Creating
/// them above the auth gate would mean constructing them with a null tenant and
/// remembering to rebuild on login — which is the kind of thing that works until
/// the first time someone signs out and back in as somebody else.
class HomeScreen extends StatelessWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthController>();
    final business = auth.business;

    // No business on the account is a real state — a half-finished registration
    // — and it must not crash the app on a null id.
    if (business == null) return const _NoBusiness();

    return MultiProvider(
      // Keyed by business id so signing in as another owner builds new
      // controllers rather than showing the previous tenant's diary.
      key: ValueKey('${business.id}:${business.timezone}'),
      providers: [
        ChangeNotifierProvider(
          create: (_) => CalendarController(api: auth.api, businessId: business.id),
        ),
        ChangeNotifierProvider(
          create: (_) => ClientsController(api: auth.api, businessId: business.id),
        ),
      ],
      child: const _HomeShell(),
    );
  }
}

class _HomeShell extends StatefulWidget {
  const _HomeShell();

  @override
  State<_HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<_HomeShell> with WidgetsBindingObserver {
  int _tab = HomeTab.today;

  /// Requests from a tapped notification. Optional so the shell can be built
  /// on its own (tests); the app always provides it.
  HomeNavigation? _navigation;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _navigation = Provider.of<HomeNavigation?>(context, listen: false)?..addListener(_onNavigation);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      context.read<AuthController>().refreshSession();
      // A request made before this shell existed: a cold-start tap, or one that
      // switched business and so built a new shell.
      _onNavigation();
    });
  }

  @override
  void dispose() {
    _navigation?.removeListener(_onNavigation);
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  void _onNavigation() {
    final navigation = _navigation;
    if (!mounted || navigation == null) return;
    final tab = navigation.takeTab();
    final appointment = navigation.takeAppointment();
    if (tab != null && tab != _tab) setState(() => _tab = tab);
    if (appointment != null) unawaited(_openAppointment(appointment));
  }

  /// The Calendar on the appointment's day, with its booking sheet open. If it
  /// is no longer there (cancelled or moved since the notification), the day
  /// stays open and says so.
  Future<void> _openAppointment(AppointmentRequest request) async {
    final calendar = context.read<CalendarController>();
    final timezone = context.read<AuthController>().business?.timezone ?? 'Asia/Karachi';
    await calendar.goTo(businessTime(request.at, timezone: timezone));
    if (!mounted) return;
    CalendarEntry? entry;
    for (final day in calendar.view?.days ?? const <CalendarDay>[]) {
      for (final candidate in day.entries) {
        if (candidate.id == request.bookingId) entry = candidate;
      }
    }
    if (entry == null) {
      ScaffoldMessenger.maybeOf(context)?.showSnackBar(
        const SnackBar(content: Text('That appointment has changed or was cancelled.')),
      );
      return;
    }
    await showBookingSheet(context, controller: calendar, entry: entry);
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // Coming back to the app is exactly when a stale screen is most misleading:
    // the session may have died while the phone was in a pocket, and bookings
    // may have arrived over WhatsApp while it was.
    if (state != AppLifecycleState.resumed) return;
    context.read<AuthController>().refreshSession();
    context.read<CalendarController>().load(quiet: true);
  }

  @override
  Widget build(BuildContext context) {
    final auth = context.watch<AuthController>();
    final business = auth.business;

    final scale = MediaQuery.textScalerOf(context).scale(14) / 14;
    final largeText = scale > 1.3;
    final bottom = MediaQuery.paddingOf(context).bottom;
    // The glass bar floats 12 above the safe area; the sheet runs underneath
    // it so the list shows through the blur.
    final navHeight = 64 + 12 + bottom;
    return SheetScaffold(
      // Today's header carries the day's takings, so it is taller there.
      heroHeight: (_tab == 0 ? 286 : (_tab == 1 || _tab == 2) && !largeText ? (_tab == 1 ? 196 : 202) : 164) + MediaQuery.paddingOf(context).top,
      fitHero: largeText,
      bottomBar: largeText ? _nav() : null,
      overlap: 0,
      hero: SafeArea(
        bottom: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(24, 16, 24, 0),
          child: _tab == 1 && !largeText ? const CalendarHeroHeader()
              : _tab == 2 && !largeText ? const ClientsHeroHeader() : Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        if (_tab == 0 && !largeText)
                          Text(greeting(DateTime.now()),
                            style: const TextStyle(fontSize: 13, color: Sc.onTealMuted)),
                        Text(
                          business?.name ?? 'Your business',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(
                            fontSize: 21,
                            fontWeight: FontWeight.w500,
                            color: Colors.white,
                            letterSpacing: -0.2,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 4),
                  const InboxBell(),
                  const SizedBox(width: 4),
                  _avatar(context, auth),
                ],
              ),
              if (_tab == 0 && !largeText) ...[
                const SizedBox(height: 18),
                const TodayHeaderStats(),
              ],
              const SizedBox(height: 10),
              SessionPill(
                health: auth.health,
                onTap: auth.health == SessionHealth.live ? null : () => _openQr(context),
              ),
            ],
          ),
        ),
      ),
      sheetPadding: EdgeInsets.fromLTRB(24, 26, 24, largeText ? 0 : bottom),
      // IndexedStack, not a switch: rebuilding the tab from scratch on every tap
      // would refetch the diary and lose the client search the owner just typed.
      sheet: IndexedStack(
        index: _tab,
        children: const [
          TodayTab(),
          CalendarTab(),
          ClientsTab(),
          GrowTab(),
          SettingsTab(),
        ],
      ),
      floating: [
        // Only where a walk-in means something: the diary. On the clients and
        // settings tabs a floating "+" would be an invitation to type a customer
        // in by hand, which is the one thing this CRM does not want.
        if (!largeText && (_tab == 0 || _tab == 1))
          Positioned(
            right: 22,
            bottom: navHeight + 14,
            child: FloatingActionButton.extended(
              onPressed: () => _walkIn(context),
              backgroundColor: Sc.teal,
              foregroundColor: Colors.white,
              elevation: 0,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
              icon: const Icon(Icons.add_rounded, size: 22),
              label: const Text('Walk-in', style: TextStyle(fontWeight: FontWeight.w600)),
            ),
          ),
        if (!largeText) Positioned(left: 12, right: 12, bottom: 12 + bottom, child: _glassNav()),
      ],
    );
  }

  Future<void> _walkIn(BuildContext context) async {
    final calendar = context.read<CalendarController>();
    final booked = await showWalkInSheet(context, controller: calendar);
    if (!booked || !context.mounted) return;

    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(
        behavior: SnackBarBehavior.floating,
        backgroundColor: Sc.teal900,
        content: Text('Booked. The slot is reserved.'),
      ),
    );
  }

  Widget _avatar(BuildContext context, AuthController auth) {
    final initials = _initials(auth.me?.name ?? auth.business?.name ?? '?');

    return PopupMenuButton<String>(
      tooltip: 'Account',
      color: Colors.white,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
      onSelected: (value) {
        if (value == 'signout') auth.logout();
        if (value.startsWith('business:')) auth.selectBusiness(value.substring(9));
      },
      itemBuilder: (_) => [
        PopupMenuItem(
          enabled: false,
          child: Text(
            auth.me?.email ?? '',
            style: const TextStyle(fontSize: 12.5, color: Sc.slate),
          ),
        ),
        if ((auth.me?.businesses.length ?? 0) > 1)
          for (final b in auth.me!.businesses) PopupMenuItem(value: 'business:${b.id}', child: Row(children: [
            Icon(b.id == auth.business?.id ? Icons.check : Icons.storefront_outlined, size: 18), const SizedBox(width: 10), Expanded(child: Text(b.name))])),
        const PopupMenuItem(
          value: 'signout',
          child: Text(
            'Sign out',
            style: TextStyle(fontSize: 14, fontWeight: FontWeight.w500, color: Sc.ink),
          ),
        ),
      ],
      child: Container(
        width: 48,
        height: 48,
        decoration: const BoxDecoration(color: Sc.yellow, shape: BoxShape.circle),
        alignment: Alignment.center,
        child: Text(
          initials,
          style: const TextStyle(
            fontSize: 16,
            fontWeight: FontWeight.w700,
            color: Sc.teal900,
          ),
        ),
      ),
    );
  }

  /// Frosted glass, floating over the content. The active tab's icon fills in
  /// and lifts a little, with a spring, unless the phone asks for less motion.
  Widget _glassNav() {
    const items = [
      (Icons.today_outlined, Icons.today, 'Today'),
      (Icons.calendar_month_outlined, Icons.calendar_month, 'Calendar'),
      (Icons.people_alt_outlined, Icons.people_alt, 'Clients'),
      (Icons.trending_up_rounded, Icons.trending_up_rounded, 'Grow'),
      (Icons.storefront_outlined, Icons.storefront, 'Business'),
    ];
    final still = MediaQuery.disableAnimationsOf(context);
    final motion = still ? Duration.zero : const Duration(milliseconds: 350);

    return DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(22),
        boxShadow: const [BoxShadow(color: Color(0x1F000000), blurRadius: 24, offset: Offset(0, 8))],
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(22),
        child: BackdropFilter(
          filter: ImageFilter.blur(sigmaX: 18, sigmaY: 18),
          child: Container(
            height: 64,
            decoration: BoxDecoration(
              color: Sc.paper.withValues(alpha: 0.78),
              borderRadius: BorderRadius.circular(22),
              border: Border.all(color: Colors.white.withValues(alpha: 0.7)),
            ),
            child: Row(children: [
              for (var i = 0; i < items.length; i++)
                Expanded(
                  child: Semantics(
                    button: true,
                    selected: i == _tab,
                    label: items[i].$3,
                    excludeSemantics: true,
                    child: InkWell(
                      borderRadius: BorderRadius.circular(18),
                      onTap: () {
                        if (i != _tab) HapticFeedback.selectionClick();
                        setState(() => _tab = i);
                      },
                      child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                        AnimatedSlide(
                          offset: i == _tab ? const Offset(0, -0.08) : Offset.zero,
                          duration: motion,
                          curve: Curves.easeOutBack,
                          child: AnimatedScale(
                            scale: i == _tab ? 1.12 : 1,
                            duration: motion,
                            curve: Curves.easeOutBack,
                            child: Icon(i == _tab ? items[i].$2 : items[i].$1, size: 23,
                              color: i == _tab ? Sc.teal : Sc.slate),
                          ),
                        ),
                        const SizedBox(height: 3),
                        Text(items[i].$3, maxLines: 1, overflow: TextOverflow.fade, softWrap: false,
                          style: TextStyle(fontSize: 10.5,
                            fontWeight: i == _tab ? FontWeight.w600 : FontWeight.w400,
                            color: i == _tab ? Sc.teal : Sc.slate)),
                      ]),
                    ),
                  ),
                ),
            ]),
          ),
        ),
      ),
    );
  }

  Widget _nav() {
    const items = [
      (Icons.format_list_bulleted_rounded, 'Today'),
      (Icons.calendar_today_rounded, 'Calendar'),
      (Icons.people_alt_outlined, 'Clients'),
      (Icons.trending_up_rounded, 'Grow'),
      (Icons.storefront_outlined, 'Business'),
    ];

    final largeText = MediaQuery.textScalerOf(context).scale(14) / 14 > 1.3;
    Widget destination(int index) => Expanded(
      child: Semantics(button: true, selected: index == _tab,
        child: InkWell(onTap: () => setState(() => _tab = index),
          child: ConstrainedBox(constraints: BoxConstraints(minHeight: largeText ? 48 : 60),
            child: largeText
              ? Padding(padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 8),
                  child: Row(children: [
                    Icon(items[index].$1, size: 20, color: index == _tab ? Sc.teal900 : Sc.slate),
                    const SizedBox(width: 8),
                    Expanded(child: Text(items[index].$2, maxLines: 1, softWrap: false,
                      style: TextStyle(fontSize: 11, fontWeight: index == _tab ? FontWeight.w600 : FontWeight.w400,
                        color: index == _tab ? Sc.teal900 : Sc.slate))),
                  ]))
              : Column(mainAxisSize: MainAxisSize.min, children: [
                  Icon(items[index].$1, size: 22, color: index == _tab ? Sc.teal900 : Sc.slate),
                  const SizedBox(height: 5),
                  Text(items[index].$2, textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 11, fontWeight: index == _tab ? FontWeight.w600 : FontWeight.w400,
                      color: index == _tab ? Sc.teal900 : Sc.slate)),
                  const SizedBox(height: 5),
                  Container(width: 20, height: 2, color: index == _tab ? Sc.yellow : Colors.transparent),
                ])),
        )),
    );
    return Material(color: Sc.paper, child: Container(
      decoration: const BoxDecoration(border: Border(top: BorderSide(color: Sc.navBorder))),
      child: SafeArea(top: false, child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 8),
        child: largeText ? Column(mainAxisSize: MainAxisSize.min, children: [
          if (_tab == 0 || _tab == 1) Padding(
            padding: const EdgeInsets.fromLTRB(20, 4, 20, 8),
            child: ScButton(label: 'Walk-in', onPressed: () => _walkIn(context))),
          Row(children: [destination(0), destination(1)]),
          Row(children: [destination(2), destination(3)]),
          Row(children: [destination(4), const Spacer()]),
        ]) : Row(children: [for (var i = 0; i < items.length; i++) destination(i)]),
      )),
    ));
  }

  void _openQr(BuildContext context) {
    Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const QrScreen()));
  }

  String _initials(String name) {
    final parts = name.trim().split(RegExp(r'\s+')).where((p) => p.isNotEmpty).toList();
    if (parts.isEmpty) return '?';
    if (parts.length == 1) return parts.first.characters.take(2).toString().toUpperCase();
    return (parts.first.characters.first + parts.last.characters.first).toUpperCase();
  }
}

/// Signed in, but the account has no business on it.
///
/// Reachable if registration was interrupted between creating the user and
/// creating the business. Rare, and it must not be a white screen.
class _NoBusiness extends StatelessWidget {
  const _NoBusiness();

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Sc.teal900,
      body: Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text(
                'No business on this account',
                style: TextStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.w600,
                  color: Colors.white,
                ),
              ),
              const SizedBox(height: 10),
              const Text(
                'Sign up again, or sign in with the account you registered the '
                'business on.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 13.5, color: Sc.onTealMuted, height: 1.5),
              ),
              const SizedBox(height: 22),
              TextButton(
                onPressed: () => context.read<AuthController>().logout(),
                child: const Text(
                  'Sign out',
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    letterSpacing: 0,
                    color: Sc.onTealBright,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
