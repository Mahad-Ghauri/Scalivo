import 'package:flutter/material.dart';

import '../theme.dart';
import '../widgets/sheet_scaffold.dart';
import 'login_screen.dart';
import 'register_screen.dart';

/// The first thing a signed-out owner sees.
///
/// Calm and simple: the brand, one line on what Scalivo is, and two choices.
/// Tap Sign in and the form springs up as a sheet.
class WelcomeScreen extends StatefulWidget {
  const WelcomeScreen({super.key});

  @override
  State<WelcomeScreen> createState() => _WelcomeScreenState();
}

class _WelcomeScreenState extends State<WelcomeScreen> with SingleTickerProviderStateMixin {
  late final _intro = AnimationController(vsync: this, duration: const Duration(milliseconds: 900));

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context)) {
      _intro.value = 1;
    } else {
      if (_intro.status == AnimationStatus.dismissed) _intro.forward();
    }
  }

  @override
  void dispose() {
    _intro.dispose();
    super.dispose();
  }

  Route<void> _sheetRoute(Widget screen) => PageRouteBuilder<void>(
    transitionDuration: const Duration(milliseconds: 250),
    reverseTransitionDuration: const Duration(milliseconds: 250),
    pageBuilder: (_, _, _) => screen,
    // The login screen slides its own sheet up; this only fades the change.
    transitionsBuilder: (_, animation, _, child) => FadeTransition(opacity: animation, child: child),
  );

  void _signIn() => Navigator.of(context).push(_sheetRoute(const LoginScreen()));

  /// Sign up sits on top of sign in, as it always has, so its "Sign in" tab
  /// still pops back to the form rather than to this screen.
  void _signUp() {
    final nav = Navigator.of(context);
    nav.push(_sheetRoute(const LoginScreen()));
    nav.push(_sheetRoute(const RegisterScreen()));
  }

  /// One step of the entrance: fades and rises, in order.
  Widget _step(int i, Widget child) {
    final t = CurvedAnimation(parent: _intro, curve: Interval(i * 0.12, (0.5 + i * 0.12).clamp(0, 1), curve: Curves.easeOutCubic));
    return AnimatedBuilder(
      animation: t,
      child: child,
      builder: (_, child) => Opacity(opacity: t.value,
        child: Transform.translate(offset: Offset(0, 16 * (1 - t.value)), child: child)),
    );
  }

  @override
  Widget build(BuildContext context) {
    final largeText = MediaQuery.textScalerOf(context).scale(14) > 20;

    return Scaffold(
      backgroundColor: Sc.teal900,
      body: DecoratedBox(
        decoration: const BoxDecoration(
          gradient: RadialGradient(
            center: Alignment(0.7, -0.9),
            radius: 1.3,
            colors: [Color(0xFF24594D), Sc.teal900, Color(0xFF0F2F29)],
            stops: [0, 0.45, 1],
          ),
        ),
        child: SafeArea(
          child: LayoutBuilder(builder: (context, box) => SingleChildScrollView(
            child: ConstrainedBox(
              constraints: BoxConstraints(minHeight: box.maxHeight),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(30, 24, 30, 24),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    SizedBox(height: largeText ? 24 : box.maxHeight * 0.16),
                    _step(0, const Align(alignment: Alignment.centerLeft, child: LogoMark(size: 72))),
                    const SizedBox(height: 28),
                    _step(1, const Text.rich(
                      TextSpan(children: [
                        TextSpan(text: 'A little order.\n'),
                        TextSpan(text: 'A better day.', style: TextStyle(color: Sc.yellow)),
                      ]),
                      style: TextStyle(fontSize: 36, fontWeight: FontWeight.w600, color: Colors.white,
                        height: 1.1, letterSpacing: -1.2),
                    )),
                    const SizedBox(height: 14),
                    _step(2, const Text(
                      'Bookings, clients and WhatsApp for your salon or clinic, in one place.',
                      style: TextStyle(fontSize: 14.5, color: Sc.onTealBright, height: 1.5),
                    )),
                    // Pushes the choices to the thumb's end of the screen.
                    SizedBox(height: largeText ? 32 : (box.maxHeight * 0.18).clamp(32, 200)),
                    _step(3, Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                      _Cta(label: 'Sign in', filled: true, onTap: _signIn),
                      const SizedBox(height: 10),
                      _Cta(label: 'Create an account', filled: false, onTap: _signUp),
                    ])),
                  ],
                ),
              ),
            ),
          )),
        ),
      ),
    );
  }
}

class _Cta extends StatelessWidget {
  const _Cta({required this.label, required this.filled, required this.onTap});
  final String label;
  final bool filled;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Material(
    color: filled ? Sc.yellow : Colors.white.withValues(alpha: 0.1),
    borderRadius: BorderRadius.circular(16),
    child: InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(16),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 56),
        child: Center(child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          child: Text(label, textAlign: TextAlign.center,
            style: TextStyle(fontSize: 15.5, fontWeight: FontWeight.w600,
              color: filled ? Sc.teal900 : Colors.white)),
        )),
      ),
    ),
  );
}
