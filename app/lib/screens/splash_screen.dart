import 'package:flutter/material.dart';

import '../theme.dart';
import '../widgets/scalivo_logo.dart';

/// Every launch opens here: the logo comes together while the stored token is
/// checked against the server, and its name comes out once there is an answer.
///
/// Purely visual — the decision about where to go next belongs to
/// AuthController, and this screen deliberately knows nothing about it.
class SplashScreen extends StatefulWidget {
  const SplashScreen({
    super.key,
    required this.waiting,
    required this.onDone,
    this.error,
    this.onRetry,
    this.onSignOut,
  });

  /// The check is still running, so the S keeps turning.
  final bool waiting;

  /// The logo is complete and the app can take over.
  final VoidCallback onDone;

  final String? error;
  final VoidCallback? onRetry;
  final VoidCallback? onSignOut;

  @override
  State<SplashScreen> createState() => _SplashScreenState();
}

class _SplashScreenState extends State<SplashScreen> with TickerProviderStateMixin {
  late final AnimationController _meet, _turn, _name;

  @override
  void initState() {
    super.initState();
    _meet = AnimationController(vsync: this, duration: const Duration(milliseconds: 800));
    // The S arrives upside down, one half turn away from the finished logo.
    _turn = AnimationController.unbounded(vsync: this, value: 1);
    _name = AnimationController(vsync: this, duration: const Duration(milliseconds: 1000));
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_meet.status != AnimationStatus.dismissed) return;
    if (MediaQuery.disableAnimationsOf(context)) {
      // Reduced motion: the finished logo at once.
      _meet.value = 1;
      _turn.value = 2;
      _name.value = 1;
    } else {
      _startAfter(3);
    }
  }

  /// Starts a few frames in. The first ones are slow to draw, and the halves
  /// would slide in while the phone still shows its own launch screen.
  void _startAfter(int frames) {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      if (frames > 1) {
        setState(() => _startAfter(frames - 1));
      } else {
        _meet.forward().whenComplete(_next);
      }
    });
  }

  @override
  void didUpdateWidget(SplashScreen old) {
    super.didUpdateWidget(old);
    // Try again and Sign out both clear the error: carry on from where the logo stopped.
    if (old.error != null && widget.error == null && _meet.isCompleted && !_turn.isAnimating) _next();
  }

  /// Turns the S over while there is something to wait for, then brings out the name.
  void _next() {
    if (_name.isCompleted) return;
    if (widget.waiting || _turn.value.round().isOdd) {
      _turn
          .animateTo(_turn.value + 1, duration: const Duration(milliseconds: 650), curve: logoTurn)
          .whenComplete(_next);
    } else if (widget.error == null) {
      _name.forward().whenComplete(widget.onDone);
    }
  }

  @override
  void dispose() {
    _meet.dispose();
    _turn.dispose();
    _name.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final words = _name.drive(CurveTween(curve: const Interval(0.55, 0.95, curve: Curves.easeOut)));

    return Scaffold(
      backgroundColor: Sc.teal900,
      body: SafeArea(
        minimum: const EdgeInsets.all(28),
        child: Column(children: [
          const Spacer(flex: 5),
          SizedBox(height: 130, child: Center(child: LogoOpening(meet: _meet, turn: _turn, name: _name))),
          Expanded(
            flex: 6,
            child: SingleChildScrollView(
              child: Column(children: widget.error != null ? _problem() : [
                FadeTransition(
                  opacity: words,
                  child: const Text('Bookings that live in WhatsApp', textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 14, color: Sc.onTealBright)),
                ),
                // Only with reduced motion, where nothing else shows that the app is busy.
                if (widget.waiting && _name.isCompleted) const Padding(
                  padding: EdgeInsets.only(top: 40),
                  child: SizedBox(width: 22, height: 22,
                    child: CircularProgressIndicator(strokeWidth: 2.5, color: Sc.yellow)),
                ),
              ]),
            ),
          ),
          FadeTransition(
            opacity: words,
            child: const Text('Bookings, clients and WhatsApp in one place', textAlign: TextAlign.center,
              style: TextStyle(fontSize: 13, color: Sc.onTealBright)),
          ),
        ]),
      ),
    );
  }

  List<Widget> _problem() => [
    const SizedBox(height: 20),
    Text(widget.error!, textAlign: TextAlign.center, style: const TextStyle(color: Colors.white)),
    const SizedBox(height: 16),
    TextButton(onPressed: widget.onRetry,
      child: const Text('Try again', style: TextStyle(color: Colors.white))),
    TextButton(onPressed: widget.onSignOut,
      child: const Text('Sign out', style: TextStyle(color: Colors.white))),
  ];
}
