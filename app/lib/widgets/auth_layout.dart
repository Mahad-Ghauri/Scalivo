import 'package:flutter/material.dart';

import '../theme.dart';
import 'review_globe.dart';
import 'sheet_scaffold.dart';

/// The pieces the sign-in and sign-up screens share, so switching between them
/// reads as one screen changing its form rather than two different screens.

/// Rounder than the app's other sheets: these two screens are the welcome, and
/// the softer edge is part of the look.
const authSheetRadius = Radius.circular(28);

bool _keyboardUp(BuildContext context) => MediaQuery.viewInsetsOf(context).bottom > 0;
bool _largeText(BuildContext context) => MediaQuery.textScalerOf(context).scale(14) > 20;

/// Shrinks while the keyboard is up, so the fields are not pushed off screen.
double authHeroHeight(BuildContext context, {bool preview = false}) =>
    (_keyboardUp(context) ? 104.0 : _largeText(context) ? 200.0 : showsPreview(context, preview) ? 356.0 : 236.0) +
    MediaQuery.paddingOf(context).top;

/// The review globe needs a tall screen with the keyboard down and normal
/// text; anywhere else they would push the form off screen.
bool showsPreview(BuildContext context, bool preview) =>
    preview && !_keyboardUp(context) && !_largeText(context) && MediaQuery.sizeOf(context).height >= 700;

/// Logo, then "A little order. / A better day." — the second line in mustard.
class AuthHero extends StatelessWidget {
  const AuthHero({super.key, this.onBack, this.preview = false});

  /// The review globe instead of the tagline, where there is room.
  final bool preview;

  /// Shown as a back arrow before the logo when the form was opened from the
  /// welcome screen.
  final VoidCallback? onBack;

  @override
  Widget build(BuildContext context) {
    final keyboardUp = _keyboardUp(context);
    final largeText = _largeText(context);

    return SafeArea(
      bottom: false,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 26, vertical: 20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Row(children: [
              if (onBack != null) ...[
                IconButton(
                  onPressed: onBack,
                  tooltip: 'Back',
                  icon: const Icon(Icons.arrow_back_rounded, color: Colors.white),
                  style: IconButton.styleFrom(minimumSize: const Size(48, 48)),
                ),
                const SizedBox(width: 4),
              ],
              if (!keyboardUp) ...[const LogoMark(size: 36), const SizedBox(width: 12)],
              Expanded(child: Text('scalivo', style: TextStyle(fontSize: keyboardUp || largeText ? 18 : 24,
                fontWeight: FontWeight.w500, color: Colors.white, letterSpacing: -0.8))),
            ]),
            if (showsPreview(context, preview)) ...[
              const SizedBox(height: 14),
              ReviewGlobe(height: 244),
            ] else if (!keyboardUp && !largeText) ...[
              const SizedBox(height: 24),
              const Text.rich(
                TextSpan(children: [
                  TextSpan(text: 'A little order.\n'),
                  TextSpan(text: 'A better day.', style: TextStyle(color: Sc.yellow)),
                ]),
                style: TextStyle(fontSize: 34, fontWeight: FontWeight.w600, color: Colors.white,
                  height: 1.15, letterSpacing: -1),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
