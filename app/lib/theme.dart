import 'package:flutter/cupertino.dart' show CupertinoPageTransitionsBuilder;
import 'package:flutter/material.dart';

/// Shared Scalivo design tokens. Action and text colours meet normal-text contrast.
abstract final class Sc {
  static const paper = Color(0xFFF8F7EF);

  // Forest ink on warm paper; mustard marks attention.
  static const teal900 = Color(0xFF153D35); // scaffold + hero
  static const teal = Color(0xFF28695C); // primary action
  static const tealDisabled = Color(0xFF9CCDC6);
  static const tealSoft = Color(0xFFEAF4F2); // soft fill on white
  static const tealSurface = Color(0xFFF6FAF9);

  static const yellow = Color(0xFFE7B74D); // logo, focused field, active tab

  // Text on white.
  static const ink = Color(0xFF12211F);
  static const inkMuted = Color(0xFF4B5B59);
  static const slate = Color(0xFF526563); // field labels
  static const slateLight = Color(0xFF627573);
  static const slateFaint = Color(0xFF627573);

  // Text on teal. Lifted along with the ground — the same muted tones that read
  // fine on #0D302E lose contrast against the lighter #154D46.
  static const onTealBright = Color(0xFFBFE7E1);
  static const onTealMuted = Color(0xFFA3C7C2);
  static const onTealFaint = Color(0xFF93BDB8);
  static const onTealDim = Color(0xFF7BA9A4);

  // Lines.
  static const hairline = Color(0xFFDADDD2); // idle field underline
  static const divider = Color(0xFFE3E4DA); // list row separator
  static const navBorder = Color(0xFFDADDD2);
  static const chipFill = Color(0xFFEEEFE6);
  static const fieldBorder = Color(0xFFE0DDD3); // idle edge of a boxed field

  /// Boxed fields and the forest button on the sign-in and sign-up screens.
  static const boxRadius = 14.0;

  // Danger — invalid input, and WhatsApp being down.
  static const danger = Color(0xFFD64545);
  static const dangerText = Color(0xFFC73B3B);
  static const dangerBg = Color(0xFFFDECEC);
  static const dangerTitle = Color(0xFF8F2020);
  static const dangerBody = Color(0xFFA05555);

  // Warning — the yellow banner.
  static const warnBg = Color(0xFFFFF7E3);
  static const warnTitle = Color(0xFF7A5A05);
  static const warnBody = Color(0xFF7B6424);
  static const warnIcon = Color(0xFFB98A0C);

  /// A restrained paper edge shared by full screens and action sheets.
  static const sheetRadius = Radius.circular(16);

  /// Buttons grow with their labels; 56 is their minimum height.
  static const buttonHeight = 56.0;
  static const buttonRadius = 8.0;
  static const buttonTracking = 0.2; // Calm tracking for sentence-case actions
}

ThemeData buildScalivoTheme() {
  final base = ThemeData(
    useMaterial3: true,
    fontFamily: 'Poppins',
    scaffoldBackgroundColor: Sc.teal900,
    colorScheme: ColorScheme.fromSeed(
      seedColor: Sc.teal,
      primary: Sc.teal,
      surface: Sc.paper,
      brightness: Brightness.light,
    ),
  );

  return base.copyWith(
    textTheme: base.textTheme.apply(bodyColor: Sc.ink, displayColor: Sc.ink),
    dividerColor: Sc.divider,
    chipTheme: base.chipTheme.copyWith(
      backgroundColor: Sc.chipFill,
      selectedColor: Sc.tealSoft,
      disabledColor: Sc.chipFill,
      checkmarkColor: Sc.teal,
      side: const BorderSide(color: Sc.fieldBorder),
      labelStyle: base.textTheme.labelLarge?.copyWith(color: Sc.ink),
      secondaryLabelStyle: base.textTheme.labelLarge?.copyWith(color: Sc.teal),
      iconTheme: const IconThemeData(color: Sc.inkMuted, size: 18),
    ),
    visualDensity: VisualDensity.standard,
    splashFactory: InkRipple.splashFactory,
    // Every pushed screen gets the same quiet paper header.
    appBarTheme: const AppBarTheme(
      backgroundColor: Sc.paper,
      surfaceTintColor: Sc.paper,
      foregroundColor: Sc.ink,
      elevation: 0,
      scrolledUnderElevation: 0.5,
      centerTitle: false,
      titleTextStyle: TextStyle(fontFamily: 'Poppins', fontSize: 19, fontWeight: FontWeight.w600, color: Sc.ink, letterSpacing: -0.1),
    ),
    floatingActionButtonTheme: FloatingActionButtonThemeData(
      backgroundColor: Sc.teal,
      foregroundColor: Colors.white,
      elevation: 0,
      highlightElevation: 0,
      extendedTextStyle: const TextStyle(fontFamily: 'Poppins', fontWeight: FontWeight.w600, fontSize: 14.5),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Sc.buttonRadius)),
    ),
    textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(
      foregroundColor: Sc.teal,
      minimumSize: const Size(48, 48),
      textStyle: const TextStyle(fontFamily: 'Poppins', fontWeight: FontWeight.w600, fontSize: 14),
    )),
    outlinedButtonTheme: OutlinedButtonThemeData(style: OutlinedButton.styleFrom(
      foregroundColor: Sc.teal,
      minimumSize: const Size(48, 48),
      side: const BorderSide(color: Sc.fieldBorder),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Sc.buttonRadius)),
      textStyle: const TextStyle(fontFamily: 'Poppins', fontWeight: FontWeight.w600, fontSize: 14),
    )),
    filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(
      backgroundColor: Sc.teal,
      foregroundColor: Colors.white,
      minimumSize: const Size(48, 48),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Sc.buttonRadius)),
      textStyle: const TextStyle(fontFamily: 'Poppins', fontWeight: FontWeight.w600, fontSize: 14),
    )),
    dialogTheme: DialogThemeData(
      backgroundColor: Colors.white,
      surfaceTintColor: Colors.white,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      titleTextStyle: const TextStyle(fontFamily: 'Poppins', fontSize: 18, fontWeight: FontWeight.w600, color: Sc.ink),
      contentTextStyle: const TextStyle(fontFamily: 'Poppins', fontSize: 14, color: Sc.inkMuted, height: 1.4),
    ),
    bottomSheetTheme: const BottomSheetThemeData(
      backgroundColor: Sc.paper,
      surfaceTintColor: Sc.paper,
      showDragHandle: true,
      dragHandleColor: Sc.hairline,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.vertical(top: Sc.sheetRadius)),
    ),
    snackBarTheme: SnackBarThemeData(
      behavior: SnackBarBehavior.floating,
      backgroundColor: Sc.teal900,
      contentTextStyle: const TextStyle(fontFamily: 'Poppins', color: Colors.white, fontSize: 14),
      actionTextColor: Sc.yellow,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Sc.buttonRadius)),
    ),
    progressIndicatorTheme: const ProgressIndicatorThemeData(color: Sc.teal, linearTrackColor: Sc.tealSoft),
    switchTheme: SwitchThemeData(
      thumbColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? Colors.white : null),
      trackColor: WidgetStateProperty.resolveWith((s) => s.contains(WidgetState.selected) ? Sc.teal : null),
    ),
    listTileTheme: const ListTileThemeData(
      iconColor: Sc.slate,
      minVerticalPadding: 10,
      titleTextStyle: TextStyle(fontFamily: 'Poppins', fontSize: 15, fontWeight: FontWeight.w500, color: Sc.ink),
      subtitleTextStyle: TextStyle(fontFamily: 'Poppins', fontSize: 13, color: Sc.slate),
    ),
    pageTransitionsTheme: const PageTransitionsTheme(builders: {
      TargetPlatform.android: _CalmTransitions(FadeForwardsPageTransitionsBuilder()),
      TargetPlatform.iOS: _CalmTransitions(CupertinoPageTransitionsBuilder()),
      TargetPlatform.macOS: _CalmTransitions(CupertinoPageTransitionsBuilder()),
      TargetPlatform.windows: _CalmTransitions(FadeForwardsPageTransitionsBuilder()),
      TargetPlatform.linux: _CalmTransitions(FadeForwardsPageTransitionsBuilder()),
      TargetPlatform.fuchsia: _CalmTransitions(FadeForwardsPageTransitionsBuilder()),
    }),
  );
}

/// The platform's own page transition, or none at all when the owner has
/// asked their phone to reduce motion.
class _CalmTransitions extends PageTransitionsBuilder {
  const _CalmTransitions(this.inner);
  final PageTransitionsBuilder inner;

  @override
  Widget buildTransitions<T>(PageRoute<T> route, BuildContext context, Animation<double> animation,
      Animation<double> secondaryAnimation, Widget child) {
    if (MediaQuery.maybeDisableAnimationsOf(context) ?? false) return child;
    return inner.buildTransitions(route, context, animation, secondaryAnimation, child);
  }
}
