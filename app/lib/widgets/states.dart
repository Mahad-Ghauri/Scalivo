import 'package:flutter/material.dart';

import '../theme.dart';
import 'sc_banner.dart';
import 'sc_button.dart';

/// The three states every data screen has besides "here is your data".
/// One look for each, so an owner learns them once.

/// Something is on its way.
class LoadingState extends StatelessWidget {
  const LoadingState({super.key, this.label = 'Loading'});

  final String label;

  @override
  Widget build(BuildContext context) => Center(
    child: Semantics(
      label: label,
      liveRegion: true,
      child: const Padding(
        padding: EdgeInsets.all(32),
        child: SizedBox(width: 28, height: 28, child: CircularProgressIndicator(strokeWidth: 2.6, color: Sc.teal)),
      ),
    ),
  );
}

/// It did not load. Says so plainly and offers the one thing to do about it.
class ErrorState extends StatelessWidget {
  const ErrorState({
    super.key,
    required this.onRetry,
    this.title = 'Couldn’t load this',
    this.message = 'Check your connection and try again.',
    this.centered = true,
  });

  final VoidCallback? onRetry;
  final String title;
  final String? message;

  /// Fill the screen (nothing else to show) or sit inline above stale data.
  final bool centered;

  @override
  Widget build(BuildContext context) {
    final banner = ScBanner(
      title: title,
      message: message,
      action: ScButton(label: 'Try again', onPressed: onRetry),
    );
    if (!centered) return Padding(padding: const EdgeInsets.only(bottom: 18), child: banner);
    return Center(
      child: SingleChildScrollView(padding: const EdgeInsets.all(24), child: banner),
    );
  }
}

/// Nothing here yet: what this place is for, and how it fills up.
class EmptyState extends StatelessWidget {
  const EmptyState({
    super.key,
    required this.icon,
    required this.title,
    required this.message,
    this.action,
  });

  final IconData icon;
  final String title;
  final String message;
  final Widget? action;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 28, horizontal: 8),
    child: Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 56,
          height: 56,
          decoration: const BoxDecoration(color: Sc.tealSoft, shape: BoxShape.circle),
          alignment: Alignment.center,
          child: Icon(icon, size: 26, color: Sc.teal),
        ),
        const SizedBox(height: 14),
        Text(title, textAlign: TextAlign.center,
          style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: Sc.ink)),
        const SizedBox(height: 6),
        Text(message, textAlign: TextAlign.center,
          style: const TextStyle(fontSize: 13.5, color: Sc.slate, height: 1.4)),
        if (action != null) ...[const SizedBox(height: 16), action!],
      ],
    ),
  );
}
