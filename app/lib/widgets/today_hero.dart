import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api/models.dart';
import '../format.dart';
import '../state/calendar_controller.dart';
import '../theme.dart';

/// The numbers behind the Today header, worked out once from the day's entries.
class DayStats {
  DayStats._({
    required this.expectedMinor,
    required this.live,
    required this.done,
    required this.toConfirm,
    required this.freeFrom,
    required this.freeTo,
  });

  factory DayStats.of(List<CalendarEntry> entries, DateTime now) {
    final live = entries.where((e) => e.status != 'cancelled' && e.status != 'no_show').toList()
      ..sort((a, b) => a.startsAt.compareTo(b.startsAt));
    // The longest stretch still ahead with nothing booked, if it is worth
    // mentioning: an hour or more, between two appointments.
    DateTime? from, to;
    for (var i = 0; i + 1 < live.length; i++) {
      final start = live[i].endsAt.isAfter(now) ? live[i].endsAt : now;
      final end = live[i + 1].startsAt;
      if (!end.isAfter(start)) continue;
      final gap = end.difference(start);
      if (gap.inMinutes >= 60 && (from == null || gap > to!.difference(from))) {
        from = start;
        to = end;
      }
    }
    return DayStats._(
      expectedMinor: live.fold(0, (sum, e) => sum + e.priceMinor),
      live: live.length,
      done: live.where((e) => e.status == 'completed').length,
      toConfirm: live.where((e) => e.status == 'pending').length,
      freeFrom: from,
      freeTo: to,
    );
  }

  final int expectedMinor;
  final int live;
  final int done;
  final int toConfirm;
  final DateTime? freeFrom;
  final DateTime? freeTo;

  /// One plain sentence about the day, the way a front-desk manager would say it.
  String get sentence {
    if (live == 0) return 'Nothing booked yet today.';
    if (done == live) return 'All $live done for today.';
    final parts = <String>[
      if (toConfirm > 0) '$toConfirm waiting for you to confirm.',
      if (freeFrom != null) 'Free from ${hhmm(freeFrom!)} to ${hhmm(freeTo!)}.',
    ];
    return parts.isEmpty ? '${live - done} still to come.' : parts.join(' ');
  }
}

String greeting(DateTime now) =>
    now.hour < 12 ? 'Good morning' : now.hour < 17 ? 'Good afternoon' : 'Good evening';

/// Takings, progress and the day in a sentence, on the forest header.
class TodayHeaderStats extends StatelessWidget {
  const TodayHeaderStats({super.key});

  @override
  Widget build(BuildContext context) {
    final calendar = context.watch<CalendarController>();
    final ready = calendar.view != null && isSameDay(calendar.selectedDay, startOfToday());
    final stats = DayStats.of(ready ? calendar.entries : const [], DateTime.now());
    final still = MediaQuery.disableAnimationsOf(context);
    final motion = still ? Duration.zero : const Duration(milliseconds: 1100);
    final progress = stats.live == 0 ? 0.0 : stats.done / stats.live;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text('Expected today', style: TextStyle(fontSize: 12.5, color: Sc.onTealMuted)),
                  Semantics(
                    label: 'Expected today ${money(stats.expectedMinor)}',
                    excludeSemantics: true,
                    child: TweenAnimationBuilder<double>(
                      tween: Tween(end: stats.expectedMinor.toDouble()),
                      duration: motion,
                      curve: Curves.easeOutCubic,
                      builder: (_, value, _) => FittedBox(
                        fit: BoxFit.scaleDown,
                        alignment: Alignment.centerLeft,
                        child: Text.rich(
                          TextSpan(children: [
                            const TextSpan(text: 'Rs ', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w400, color: Sc.onTealMuted, letterSpacing: 0)),
                            TextSpan(text: money(value.round()).substring(3)),
                          ]),
                          maxLines: 1,
                          style: const TextStyle(fontSize: 40, fontWeight: FontWeight.w300, color: Colors.white,
                            letterSpacing: -1.4, height: 1.1, fontFeatures: [FontFeature.tabularFigures()]),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 12),
            Semantics(
              label: '${stats.done} of ${stats.live} done',
              excludeSemantics: true,
              child: SizedBox(
                width: 62,
                height: 62,
                child: TweenAnimationBuilder<double>(
                  tween: Tween(end: progress),
                  duration: motion,
                  curve: Curves.easeOutCubic,
                  builder: (_, value, _) => Stack(alignment: Alignment.center, children: [
                    Positioned.fill(
                      child: CircularProgressIndicator(
                        value: value,
                        strokeWidth: 5,
                        strokeCap: StrokeCap.round,
                        color: Sc.yellow,
                        backgroundColor: Colors.white.withValues(alpha: 0.12),
                      ),
                    ),
                    Column(mainAxisSize: MainAxisSize.min, children: [
                      Text('${stats.done}/${stats.live}', style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600, color: Colors.white,
                        fontFeatures: [FontFeature.tabularFigures()])),
                      const Text('done', style: TextStyle(fontSize: 10, color: Sc.onTealMuted, height: 1)),
                    ]),
                  ]),
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 6),
        Text(
          ready ? stats.sentence : ' ',
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: TextStyle(fontSize: 13, height: 1.35,
            color: stats.toConfirm > 0 ? const Color(0xFFF3D592) : Sc.onTealBright),
        ),
      ],
    );
  }
}

/// The client who is next through the door, with the three things an owner
/// does about them: ring, message, open the booking.
class NextUpCard extends StatelessWidget {
  const NextUpCard({super.key, required this.entry, required this.onOpen, this.launcher});

  final CalendarEntry entry;
  final VoidCallback onOpen;

  /// For tests; defaults to the platform launcher.
  final Future<bool> Function(Uri)? launcher;

  /// The next appointment that is not finished: the one in progress, or the
  /// next to start.
  static CalendarEntry? pick(List<CalendarEntry> entries, DateTime now) {
    final open = entries.where((e) => !e.isTerminal && e.endsAt.isAfter(now)).toList()
      ..sort((a, b) => a.startsAt.compareTo(b.startsAt));
    return open.isEmpty ? null : open.first;
  }

  static const _faces = [Color(0xFF3E7C6F), Color(0xFFB5793A), Color(0xFF6B5A8E), Color(0xFF8A4D5C), Color(0xFF3F6E8C)];

  String _when(DateTime now) {
    if (!entry.startsAt.isAfter(now)) return 'Now';
    final m = entry.startsAt.difference(now).inMinutes;
    if (m < 1) return 'Starting';
    if (m < 60) return 'in $m min';
    if (m < 180) return 'in ${m ~/ 60}h ${m % 60}m';
    return 'at ${hhmm(entry.startsAt)}';
  }

  @override
  Widget build(BuildContext context) {
    final now = DateTime.now();
    final name = entry.clientName ?? 'Walk-in';
    final initials = name.trim().split(RegExp(r'\s+')).take(2).map((w) => w.isEmpty ? '' : w[0].toUpperCase()).join();
    final face = _faces[name.hashCode.abs() % _faces.length];
    final phone = entry.clientPhone?.replaceAll(RegExp(r'[^0-9+]'), '');
    final pending = entry.status == 'pending';
    Future<void> open(Uri uri) async {
      final ok = await (launcher ?? (u) => launchUrl(u, mode: LaunchMode.externalApplication))(uri);
      if (!ok && context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Couldn’t open that on this device.')));
      }
    }

    return Container(
      margin: const EdgeInsets.only(bottom: 22),
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(20),
        boxShadow: const [
          BoxShadow(color: Color(0x2E0F2F29), blurRadius: 36, offset: Offset(0, 16)),
          BoxShadow(color: Color(0x0F0F2F29), blurRadius: 6, offset: Offset(0, 2)),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(children: [
            Expanded(
              child: Text('Next · ${entry.serviceName}', maxLines: 1, overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 12, color: Sc.slate)),
            ),
            Text(pending ? 'To confirm' : _when(now),
              style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600,
                color: pending ? Sc.warnTitle : Sc.teal, fontFeatures: const [FontFeature.tabularFigures()])),
          ]),
          const SizedBox(height: 12),
          Row(children: [
            CircleAvatar(radius: 23, backgroundColor: face,
              child: Text(initials, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w600, fontSize: 15))),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(name, maxLines: 1, overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w600, color: Sc.ink, letterSpacing: -0.2)),
                Text('${hhmm(entry.startsAt)} – ${hhmm(entry.endsAt)} with ${entry.staffName}',
                  maxLines: 2, overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 12.5, color: Sc.slate)),
              ]),
            ),
          ]),
          const SizedBox(height: 14),
          Wrap(spacing: 8, runSpacing: 8, children: [
            if (phone != null && phone.isNotEmpty) ...[
              _action(Icons.call_outlined, 'Call', () => open(Uri(scheme: 'tel', path: phone))),
              _action(Icons.chat_outlined, 'WhatsApp',
                () => open(Uri.parse('https://wa.me/${phone.replaceAll('+', '')}'))),
            ],
            _action(pending ? Icons.check_rounded : Icons.open_in_full_rounded, pending ? 'Confirm' : 'Open', onOpen, main: true),
          ]),
        ],
      ),
    );
  }

  Widget _action(IconData icon, String label, VoidCallback onTap, {bool main = false}) => Material(
    color: main ? Sc.teal900 : Sc.tealSoft,
    borderRadius: BorderRadius.circular(14),
    child: InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(14),
      child: Container(
        constraints: const BoxConstraints(minHeight: 44, minWidth: 88),
        padding: const EdgeInsets.symmetric(horizontal: 14),
        child: Row(mainAxisSize: MainAxisSize.min, mainAxisAlignment: MainAxisAlignment.center, children: [
          Icon(icon, size: 18, color: main ? Colors.white : Sc.teal),
          const SizedBox(width: 6),
          Text(label, style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: main ? Colors.white : Sc.teal)),
        ]),
      ),
    ),
  );
}
