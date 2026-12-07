import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../api/models.dart';
import '../format.dart';
import '../theme.dart';

/// One day on an hour grid: bookings sized by their length, blocked time,
/// labelled free gaps, and a glowing line at the current time.
///
/// Bookings that overlap (two staff at once) share the width in lanes.
class DayTimeline extends StatelessWidget {
  const DayTimeline({
    super.key,
    required this.day,
    required this.entries,
    required this.blocks,
    required this.now,
    required this.onOpen,
    this.staffNames = const {},
    this.onRemoveBlock,
  });

  /// Midnight of the day shown, in business time.
  final DateTime day;
  final List<CalendarEntry> entries;
  final List<CalendarBlock> blocks;

  /// Business wall time now; the line shows only when [day] is today.
  final DateTime now;
  final ValueChanged<CalendarEntry> onOpen;
  final Map<String, String> staffNames;
  final ValueChanged<CalendarBlock>? onRemoveBlock;

  static const hourHeight = 68.0;

  /// More bookings than this at once and lanes get too thin to read, so the
  /// overlap becomes one tile that lists them.
  static const maxLanes = 3;
  static const _gutter = 42.0;

  /// A gap shorter than this is turnaround, not free time worth showing.
  static const _minGap = Duration(minutes: 45);

  double _hours(DateTime t) => t.difference(day).inMinutes / 60;

  @override
  Widget build(BuildContext context) {
    final spans = [
      for (final e in entries) (_hours(e.startsAt), _hours(e.endsAt)),
      for (final b in blocks) (_hours(b.startsAt), _hours(b.endsAt)),
    ];
    // The grid covers the bookings, not a fixed working day: starting at 9am
    // when the first booking is at 5pm reads as an empty diary.
    final isToday = isSameDay(day, now);
    final nowH = _hours(now);
    var first = 23, last = 1;
    for (final (s, e) in spans) {
      first = math.min(first, s.floor().clamp(0, 23));
      last = math.max(last, e.ceil().clamp(1, 24));
    }
    if (spans.isEmpty) (first, last) = (9, 18);
    // Today, from now when that is earlier, so the wait reads as free time.
    if (isToday && nowH < first && nowH >= 0) first = nowH.floor();
    if (isToday && nowH > last && nowH < 24) last = nowH.ceil();
    if (last <= first) last = first + 1;
    double y(double h) => (h - first) * hourHeight;
    final clusters = _clusters(entries);

    return LayoutBuilder(builder: (context, box) {
      final width = box.maxWidth - _gutter;
      final children = <Widget>[
        for (var h = first; h <= last; h++) ...[
          Positioned(left: 0, top: y(h.toDouble()) - 7, width: _gutter - 6,
            child: Text(_hourLabel(h), style: const TextStyle(fontSize: 10.5, color: Sc.slateLight))),
          Positioned(left: _gutter - 4, right: 0, top: y(h.toDouble()),
            child: Container(height: 1, color: const Color(0xFFEBE8DF))),
        ],
        for (final gap in _gaps(first, last, isToday ? nowH : null))
          Positioned(left: _gutter, right: 0, top: y(gap.$1) + 3, height: (gap.$2 - gap.$1) * hourHeight - 6,
            child: _FreeGap(minutes: ((gap.$2 - gap.$1) * 60).round(), from: day.add(Duration(minutes: (gap.$1 * 60).round())))),
        for (final b in blocks)
          Positioned(left: _gutter, right: 0, top: y(_hours(b.startsAt)) + 3,
            height: math.max(30, (_hours(b.endsAt) - _hours(b.startsAt)) * hourHeight - 6),
            child: _BlockTile(block: b, staffName: b.staffId == null ? null : staffNames[b.staffId],
              onRemove: onRemoveBlock == null ? null : () => onRemoveBlock!(b))),
        for (final cluster in clusters)
          if (cluster.lanes > maxLanes)
            () {
              final from = cluster.entries.map((e) => e.startsAt).reduce((a, b) => a.isBefore(b) ? a : b);
              final to = cluster.entries.map((e) => e.endsAt).reduce((a, b) => a.isAfter(b) ? a : b);
              return Positioned(left: _gutter, right: 0, top: y(_hours(from)) + 2,
                height: math.max(48.0, (_hours(to) - _hours(from)) * hourHeight - 4),
                child: _GroupTile(entries: cluster.entries, from: from, to: to, onOpen: onOpen));
            }()
          else
            for (final e in cluster.entries)
              Positioned(
                left: _gutter + width * cluster.laneOf[e.id]! / cluster.lanes,
                width: width / cluster.lanes - (cluster.lanes > 1 ? 4 : 0),
                top: y(_hours(e.startsAt)) + 2,
                height: math.max(48.0, (_hours(e.endsAt) - _hours(e.startsAt)) * hourHeight - 4),
                child: _BookingTile(entry: e, narrow: cluster.lanes > 1, onTap: () => onOpen(e))),
        if (isToday && nowH >= first && nowH <= last)
          Positioned(left: 0, right: 0, top: y(nowH) - 9, child: _NowLine(label: hhmm(now).replaceAll(' AM', '').replaceAll(' PM', ''))),
      ];
      return SizedBox(height: y(last.toDouble()) + 12, child: Stack(clipBehavior: Clip.none, children: children));
    });
  }

  /// Gaps between bookings and blocks, from the first to the last of them
  /// (and from now on, for today), long enough to sell.
  List<(double, double)> _gaps(int first, int last, double? fromH) {
    final busy = [
      for (final e in entries)
        if (e.status != 'cancelled' && e.status != 'no_show') (_hours(e.startsAt), _hours(e.endsAt)),
      for (final b in blocks) (_hours(b.startsAt), _hours(b.endsAt)),
    ]..sort((a, b) => a.$1.compareTo(b.$1));
    if (busy.isEmpty) return const [];
    final out = <(double, double)>[];
    if (fromH != null && busy.first.$1 - fromH >= _minGap.inMinutes / 60) out.add((fromH, busy.first.$1));
    var cursor = busy.first.$2;
    for (final (s, e) in busy.skip(1)) {
      var start = cursor;
      if (fromH != null) start = math.max(start, fromH);
      if (s - start >= _minGap.inMinutes / 60) out.add((start, s));
      cursor = math.max(cursor, e);
    }
    return out;
  }

  /// Overlapping bookings grouped together, each with its lane.
  static List<_Cluster> _clusters(List<CalendarEntry> entries) {
    final sorted = [...entries]..sort((a, b) => a.startsAt.compareTo(b.startsAt));
    final out = <_Cluster>[];
    _Cluster? current;
    DateTime? clusterEnd;
    var laneEnds = <DateTime>[];
    for (final e in sorted) {
      if (current == null || !e.startsAt.isBefore(clusterEnd!)) {
        current = _Cluster();
        out.add(current);
        laneEnds = [];
        clusterEnd = e.endsAt;
      }
      var lane = laneEnds.indexWhere((end) => !e.startsAt.isBefore(end));
      if (lane == -1) {
        lane = laneEnds.length;
        laneEnds.add(e.endsAt);
      } else {
        laneEnds[lane] = e.endsAt;
      }
      current.entries.add(e);
      current.laneOf[e.id] = lane;
      current.lanes = laneEnds.length;
      if (e.endsAt.isAfter(clusterEnd)) clusterEnd = e.endsAt;
    }
    return out;
  }

  static String _hourLabel(int h) {
    final twelve = h % 12 == 0 ? 12 : h % 12;
    return '$twelve${h < 12 || h == 24 ? 'am' : 'pm'}';
  }
}

class _Cluster {
  final entries = <CalendarEntry>[];
  final laneOf = <String, int>{};
  int lanes = 1;
}

/// Tint and accent per status; confirmed is the normal case and stays teal.
(Color, Color, String?) _tone(String status) => switch (status) {
  'pending' => (const Color(0xFFFCF1D7), const Color(0xFFD9A132), 'To confirm'),
  'completed' => (const Color(0xFFE3F2EC), const Color(0xFF3E9C80), 'Done'),
  'no_show' => (const Color(0xFFF7E4E1), Sc.danger, 'No-show'),
  'cancelled' => (const Color(0xFFF0EFEA), Sc.slateFaint, 'Cancelled'),
  _ => (const Color(0xFFE6F0EE), Sc.teal, null),
};

class _BookingTile extends StatelessWidget {
  const _BookingTile({required this.entry, required this.narrow, required this.onTap, this.showTime = false});
  final CalendarEntry entry;
  final bool narrow;

  /// For lists without the hour grid beside them.
  final bool showTime;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final (tint, accent, label) = _tone(entry.status);
    final faded = entry.status == 'cancelled' || entry.status == 'no_show';
    final name = entry.clientName ?? 'Walk-in';
    return Semantics(
      button: true,
      label: '${hhmm(entry.startsAt)}, $name, ${entry.serviceName} with ${entry.staffName}'
          '${label == null ? '' : ', $label'}',
      excludeSemantics: true,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(14),
          child: Ink(
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(14),
              gradient: LinearGradient(colors: [tint, Colors.white], stops: const [0, 0.75]),
              boxShadow: const [BoxShadow(color: Color(0x14153D35), blurRadius: 18, offset: Offset(0, 6))],
            ),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(14),
              child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Container(width: 4, color: accent),
                Expanded(child: LayoutBuilder(builder: (context, box) {
                  final nameStyle = TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: faded ? Sc.slate : Sc.ink,
                    decoration: entry.status == 'cancelled' ? TextDecoration.lineThrough : null);
                  final tag = label == null ? null : Container(
                    padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 1.5),
                    decoration: BoxDecoration(color: tint, borderRadius: BorderRadius.circular(8)),
                    child: Text(label, maxLines: 1, style: TextStyle(fontSize: 9.5, fontWeight: FontWeight.w600,
                      color: Color.lerp(accent, Sc.ink, 0.35))),
                  );
                  // Too short for two lines: one line, and the status (or the
                  // price, when there is no status) on the right.
                  if (box.maxHeight < 60) {
                    return Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 10),
                      child: Row(children: [
                        Expanded(child: Text.rich(TextSpan(children: [
                          TextSpan(text: name, style: nameStyle),
                          if (!narrow) TextSpan(text: '  ${entry.serviceName}',
                            style: const TextStyle(fontSize: 11, color: Sc.slate)),
                        ]), maxLines: 1, overflow: TextOverflow.ellipsis)),
                        if (!narrow) ...[
                          const SizedBox(width: 8),
                          tag ?? Text(money(entry.priceMinor),
                            style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: Sc.ink)),
                        ],
                      ]),
                    );
                  }
                  return Padding(
                    padding: const EdgeInsets.fromLTRB(10, 7, 10, 6),
                    child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: nameStyle),
                        Text(narrow ? entry.serviceName
                            : '${showTime ? '${hhmm(entry.startsAt)} · ' : ''}${entry.serviceName} · ${entry.staffName}',
                          maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 11, color: Sc.slate)),
                      ])),
                      if (!narrow) ...[
                        const SizedBox(width: 8),
                        Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                          Text(money(entry.priceMinor), style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: Sc.ink)),
                          if (tag != null) Padding(padding: const EdgeInsets.only(top: 3), child: tag),
                        ]),
                      ],
                    ]),
                  );
                })),
              ]),
            ),
          ),
        ),
      ),
    );
  }
}

/// Several bookings at once, as one tile that opens the full list.
class _GroupTile extends StatelessWidget {
  const _GroupTile({required this.entries, required this.from, required this.to, required this.onOpen});
  final List<CalendarEntry> entries;
  final DateTime from, to;
  final ValueChanged<CalendarEntry> onOpen;

  @override
  Widget build(BuildContext context) {
    final title = '${entries.length} bookings · ${hhmm(from)} – ${hhmm(to)}';
    final names = entries.map((e) => (e.clientName ?? 'Walk-in').split(' ').first).join(', ');
    return Semantics(
      button: true,
      label: '$title: $names',
      excludeSemantics: true,
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          borderRadius: BorderRadius.circular(14),
          onTap: () => _showAll(context),
          child: Ink(
            decoration: BoxDecoration(
              color: Sc.teal900,
              borderRadius: BorderRadius.circular(14),
              boxShadow: const [BoxShadow(color: Color(0x26153D35), blurRadius: 18, offset: Offset(0, 6))],
            ),
            child: LayoutBuilder(builder: (context, box) => Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: Row(children: [
                Expanded(child: Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(title, maxLines: 1, overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: Colors.white)),
                  if (box.maxHeight >= 60) Text(names, maxLines: 1, overflow: TextOverflow.ellipsis,
                    style: const TextStyle(fontSize: 11, color: Sc.onTealMuted)),
                ])),
                const SizedBox(width: 8),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(color: Sc.yellow, borderRadius: BorderRadius.circular(10)),
                  child: const Text('See all', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: Sc.teal900)),
                ),
              ]),
            )),
          ),
        ),
      ),
    );
  }

  void _showAll(BuildContext context) {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Sc.paper,
      builder: (sheet) => SafeArea(child: ConstrainedBox(
        constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(sheet).height * 0.75),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 18, 20, 12),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text('${entries.length} bookings · ${hhmm(from)} – ${hhmm(to)}',
              style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w600, color: Sc.ink)),
            const SizedBox(height: 12),
            Flexible(child: ListView.separated(
              shrinkWrap: true,
              itemCount: entries.length,
              separatorBuilder: (_, _) => const SizedBox(height: 8),
              itemBuilder: (_, i) => SizedBox(height: 62, child: _BookingTile(
                entry: entries[i], narrow: false, showTime: true,
                onTap: () {
                  Navigator.of(sheet).pop();
                  onOpen(entries[i]);
                })),
            )),
          ]),
        ),
      )),
    );
  }
}

/// Hatched, so it reads as open space rather than another booking.
class _FreeGap extends StatelessWidget {
  const _FreeGap({required this.minutes, required this.from});
  final int minutes;
  final DateTime from;

  @override
  Widget build(BuildContext context) {
    return CustomPaint(
      painter: _Hatch(),
      child: Container(
        alignment: Alignment.center,
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: const Color(0xFFC5D6D1), width: 1.3),
        ),
        child: Text('Free from ${hhmm(from)} · ${duration(minutes)}',
          maxLines: 1, overflow: TextOverflow.ellipsis,
          style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: Sc.teal)),
      ),
    );
  }
}

class _Hatch extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    canvas.clipRRect(RRect.fromRectAndRadius(Offset.zero & size, const Radius.circular(14)));
    final p = Paint()..color = const Color(0x0D28695C)..strokeWidth = 7;
    for (var x = -size.height; x < size.width; x += 16) {
      canvas.drawLine(Offset(x, size.height), Offset(x + size.height, 0), p);
    }
  }

  @override
  bool shouldRepaint(_Hatch old) => false;
}

class _BlockTile extends StatelessWidget {
  const _BlockTile({required this.block, this.staffName, this.onRemove});
  final CalendarBlock block;
  final String? staffName;
  final VoidCallback? onRemove;

  @override
  Widget build(BuildContext context) {
    final who = staffName ?? 'Everyone';
    return Container(
      decoration: BoxDecoration(color: const Color(0xFFEFEDE6), borderRadius: BorderRadius.circular(14)),
      padding: const EdgeInsets.only(left: 12),
      child: Row(children: [
        const Icon(Icons.block_rounded, size: 15, color: Sc.slate),
        const SizedBox(width: 8),
        Expanded(child: Text('Blocked · $who${block.reason == null ? '' : ' · ${block.reason}'}',
          maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 12, color: Sc.slate))),
        if (onRemove != null) IconButton(
          tooltip: 'Unblock', onPressed: onRemove,
          icon: const Icon(Icons.close_rounded, size: 17, color: Sc.slate)),
      ]),
    );
  }
}

class _NowLine extends StatelessWidget {
  const _NowLine({required this.label});
  final String label;

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(child: SizedBox(height: 18, child: Row(children: [
      Container(
        padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 2),
        decoration: BoxDecoration(color: Sc.yellow, borderRadius: BorderRadius.circular(7)),
        child: Text(label, style: const TextStyle(fontSize: 9.5, fontWeight: FontWeight.w700, color: Sc.teal900)),
      ),
      Expanded(child: Container(
        height: 2,
        decoration: const BoxDecoration(
          gradient: LinearGradient(colors: [Sc.yellow, Color(0x33E7B74D)]),
          boxShadow: [BoxShadow(color: Color(0xCCE7B74D), blurRadius: 8)],
        ),
      )),
    ])));
  }
}
