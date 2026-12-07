import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../api/models.dart';
import '../../format.dart';
import '../../state/calendar_controller.dart';
import '../../theme.dart';
import '../../widgets/appointment_card.dart';
import '../../widgets/day_timeline.dart';
import '../block_time_sheet.dart';
import '../booking_sheet.dart';
import '../../state/auth_controller.dart';
import '../appointments_screen.dart';

/// The diary, one day at a time.
///
/// The week uses an agenda to keep appointments readable on a phone, with a
/// staff filter shared by both views.
class CalendarTab extends StatefulWidget {
  const CalendarTab({super.key});

  @override
  State<CalendarTab> createState() => _CalendarTabState();
}

class _CalendarTabState extends State<CalendarTab> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final controller = context.read<CalendarController>();
      controller.ensureCatalogue();
      if (controller.view == null) controller.load();
    });
  }

  Future<void> _blockTime(CalendarController controller) async {
    await showBlockTimeSheet(context, controller: controller);
  }

  @override
  Widget build(BuildContext context) {
    final controller = context.watch<CalendarController>();
    final largeText = MediaQuery.textScalerOf(context).scale(14) > 20;

    final weekAgenda = ActionChip(
      avatar: const Icon(Icons.view_agenda_outlined, size: 16),
      label: const Text('Week agenda'),
      onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(
        builder: (_) => _WeekAgenda(date: controller.selectedDay, staffId: controller.staffFilter))),
    );
    final cancelled = FilterChip(
      label: const Text('Show cancelled'),
      selected: controller.includeCancelled,
      onSelected: controller.loading ? null : controller.showCancelled,
    );

    // The timeline needs room for a name beside a price; at large text, and in
    // the seven-day agenda, the plain list reads better.
    if (largeText || controller.rangeDays > 1) {
      final header = Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _DateStrip(
            selected: controller.selectedDay,
            onPick: controller.goTo,
            onBlock: () => _blockTime(controller),
          ),
          if (controller.staffList.length > 1) ...[
            const SizedBox(height: 14),
            _StaffFilter(staff: controller.staffList, selected: controller.staffFilter, onPick: controller.setStaffFilter),
          ],
          Wrap(spacing: 12, runSpacing: 8, children: [
            cancelled,
            if (controller.rangeDays == 1) weekAgenda,
            ActionChip(avatar: const Icon(Icons.manage_search_rounded, size: 18), label: const Text('Search history'),
              onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const AppointmentsScreen()))),
          ]),
          const SizedBox(height: 16),
        ],
      );
      return DayAgenda(controller: controller, header: header);
    }

    final entries = controller.entries;
    final blocks = controller.blocks;
    final live = entries.where((e) => e.status != 'cancelled' && e.status != 'no_show').toList();
    final summary = live.isEmpty
        ? 'Nothing booked'
        : '${live.length} ${live.length == 1 ? 'booking' : 'bookings'} · '
          '${_short(live.first.startsAt)} – ${_short(live.map((e) => e.endsAt).reduce((a, b) => a.isAfter(b) ? a : b))}';
    final timezone = context.read<AuthController>().business?.timezone ?? 'Asia/Karachi';

    Widget body;
    if (controller.loading && controller.view == null) {
      body = const Padding(padding: EdgeInsets.symmetric(vertical: 60),
        child: Center(child: CircularProgressIndicator(color: Sc.teal)));
    } else if (controller.error != null && controller.view == null) {
      body = _Failed(message: controller.error!.message, onRetry: () => controller.load());
    } else if (entries.isEmpty && blocks.isEmpty) {
      body = const Padding(padding: EdgeInsets.symmetric(vertical: 40), child: _NothingOn());
    } else {
      body = DayTimeline(
        day: controller.selectedDay,
        entries: entries,
        blocks: blocks,
        now: businessTime(DateTime.now(), timezone: timezone),
        staffNames: {for (final m in controller.staffList) m.id: m.name},
        onOpen: (e) => showBookingSheet(context, controller: controller, entry: e),
        onRemoveBlock: (b) => _removeBlock(context, controller, b),
      );
    }

    return RefreshIndicator(
      color: Sc.teal,
      onRefresh: () => controller.load(quiet: true),
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: EdgeInsets.zero,
        children: [
          Text.rich(TextSpan(children: [
            TextSpan(text: summary.split(' · ').first,
              style: const TextStyle(fontWeight: FontWeight.w600, color: Sc.ink)),
            if (summary.contains(' · ')) TextSpan(text: ' · ${summary.split(' · ').skip(1).join(' · ')}'),
          ]), style: const TextStyle(fontSize: 12.5, color: Sc.slate)),
          const SizedBox(height: 10),
          SizedBox(height: 40, child: ListView(scrollDirection: Axis.horizontal, children: [
            if (controller.staffList.length > 1) ...[
              _pill('Everyone', controller.staffFilter == null, () => controller.setStaffFilter(null)),
              for (final m in controller.staffList)
                _pill(m.name, controller.staffFilter == m.id, () => controller.setStaffFilter(m.id)),
            ],
            Padding(padding: const EdgeInsets.only(right: 8), child: cancelled),
            weekAgenda,
          ])),
          const SizedBox(height: 18),
          body,
          const SizedBox(height: 170),
        ],
      ),
    );
  }

  static String _short(DateTime t) {
    final h = t.hour % 12 == 0 ? 12 : t.hour % 12;
    return '$h${t.minute == 0 ? '' : ':${t.minute.toString().padLeft(2, '0')}'}${t.hour < 12 ? 'am' : 'pm'}';
  }

  Widget _pill(String label, bool on, VoidCallback onTap) => Padding(
    padding: const EdgeInsets.only(right: 8),
    child: Semantics(button: true, selected: on, child: Material(
      color: on ? Sc.teal900 : Colors.white,
      shape: StadiumBorder(side: BorderSide(color: on ? Sc.teal900 : const Color(0xFFE6E2D7))),
      child: InkWell(
        customBorder: const StadiumBorder(),
        onTap: onTap,
        child: Padding(padding: const EdgeInsets.symmetric(horizontal: 14),
          child: Center(child: Text(label, style: TextStyle(fontSize: 12.5,
            fontWeight: on ? FontWeight.w600 : FontWeight.w500, color: on ? Colors.white : Sc.inkMuted)))),
      ),
    )),
  );
}

/// The calendar's header on the forest hero: the date, jump / block / search,
/// and the week. Only for moving between dates; the day's takings live on Today.
class CalendarHeroHeader extends StatelessWidget {
  const CalendarHeroHeader({super.key});

  @override
  Widget build(BuildContext context) {
    final controller = context.watch<CalendarController>();
    final selected = controller.selectedDay;
    final today = startOfToday();
    final isToday = isSameDay(selected, today);
    final start = selected.subtract(const Duration(days: 3));
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
      'August', 'September', 'October', 'November', 'December'];
    const days = ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY', 'SUNDAY'];
    final rel = isToday ? 'TODAY' : isSameDay(selected, today.add(const Duration(days: 1))) ? 'TOMORROW'
        : isSameDay(selected, today.subtract(const Duration(days: 1))) ? 'YESTERDAY' : '${selected.year}';

    Widget icon(IconData i, String tip, VoidCallback onTap) => Padding(
      padding: const EdgeInsets.only(left: 7),
      child: Material(
        color: Colors.white.withValues(alpha: 0.08),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12),
          side: BorderSide(color: Colors.white.withValues(alpha: 0.12))),
        child: InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: onTap,
          child: Tooltip(message: tip, child: SizedBox(width: 40, height: 40,
            child: Icon(i, size: 19, color: const Color(0xFFE6F2EF)))),
        ),
      ),
    );

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
      Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('${days[selected.weekday - 1]} · $rel',
            style: const TextStyle(fontSize: 11, letterSpacing: 2.2, color: Sc.onTealMuted)),
          Text.rich(TextSpan(children: [
            TextSpan(text: '${selected.day} ', style: const TextStyle(fontWeight: FontWeight.w600)),
            TextSpan(text: months[selected.month - 1]),
          ]), style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w300, color: Colors.white,
            letterSpacing: -1, height: 1.15)),
        ])),
        if (!isToday) icon(Icons.today_rounded, 'Go to today', () => controller.goTo(today)),
        icon(Icons.calendar_month_rounded, 'Choose date', () async {
          final picked = await showDatePicker(context: context, initialDate: selected,
            firstDate: today.subtract(const Duration(days: 365)), lastDate: today.add(const Duration(days: 365)));
          if (picked != null) controller.goTo(picked);
        }),
        icon(Icons.event_busy_rounded, 'Block time off', () => showBlockTimeSheet(context, controller: controller)),
        icon(Icons.search_rounded, 'Search history', () => Navigator.of(context).push(
          MaterialPageRoute<void>(builder: (_) => const AppointmentsScreen()))),
      ]),
      const SizedBox(height: 14),
      Row(children: [
        for (var i = 0; i < 7; i++) Expanded(child: _day(start.add(Duration(days: i)), selected, today, controller.goTo)),
      ]),
    ]);
  }

  Widget _day(DateTime date, DateTime selected, DateTime today, ValueChanged<DateTime> onPick) {
    final on = isSameDay(date, selected);
    final isToday = isSameDay(date, today);
    return Semantics(button: true, selected: on, label: dayLabelLong(date), excludeSemantics: true,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 2.5),
        child: GestureDetector(
          onTap: () => onPick(date),
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 220),
            curve: Curves.easeOutCubic,
            padding: const EdgeInsets.symmetric(vertical: 7),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(15),
              gradient: on ? const LinearGradient(begin: Alignment.topCenter, end: Alignment.bottomCenter,
                colors: [Color(0xFFF1C866), Color(0xFFE0A93C)]) : null,
              boxShadow: on ? const [BoxShadow(color: Color(0x59E7B74D), blurRadius: 18, offset: Offset(0, 7))] : null,
            ),
            child: Column(children: [
              Text(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][date.weekday - 1],
                style: TextStyle(fontSize: 10.5, color: on ? const Color(0xFF5B4210) : Sc.onTealMuted)),
              Text('${date.day}', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w500,
                color: on ? Sc.teal900 : Colors.white)),
              const SizedBox(height: 3),
              Container(width: 5, height: 5, decoration: BoxDecoration(shape: BoxShape.circle,
                color: isToday ? (on ? Sc.teal900 : const Color(0xFF7FE0B5)) : Colors.transparent)),
            ]),
          ),
        ),
      ),
    );
  }
}

/// Seven days at a time, anchored on the selected one, plus a jump to any date.
///
/// Anchored rather than fixed to the current week: an owner looking at next
/// Tuesday wants the days either side of it, not the days either side of today.
class _DateStrip extends StatelessWidget {
  const _DateStrip({
    required this.selected,
    required this.onPick,
    required this.onBlock,
  });

  final DateTime selected;
  final ValueChanged<DateTime> onPick;
  final VoidCallback onBlock;

  @override
  Widget build(BuildContext context) {
    final start = selected.subtract(const Duration(days: 3));
    final largeText = MediaQuery.textScalerOf(context).scale(24) > 36;
    final heading = Text(
      dayLabelLong(selected),
      style: const TextStyle(
        fontSize: 24,
        fontWeight: FontWeight.w500,
        color: Sc.ink,
        letterSpacing: -0.2,
      ),
    );

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (largeText) heading,
        Row(
          mainAxisAlignment: MainAxisAlignment.end,
          children: [
            if (!largeText) Expanded(child: heading),
            if (!isSameDay(selected, startOfToday()))
              TextButton(
                onPressed: () => onPick(startOfToday()),
                style: TextButton.styleFrom(
                  padding: const EdgeInsets.symmetric(horizontal: 10),
                  minimumSize: const Size(48, 48),
                ),
                child: const Text(
                  'Today',
                  style: TextStyle(
                    fontSize: 11.5,
                    fontWeight: FontWeight.w600,
                    letterSpacing: 0,
                    color: Sc.teal,
                  ),
                ),
              ),
            IconButton(
              onPressed: () => _jump(context),
              tooltip: 'Choose date',
              icon: const Icon(Icons.calendar_month_rounded, size: 19, color: Sc.slate),
            ),
            // Blocking lives in a menu rather than on the floating button: that
            // button is for adding a customer, and the two are opposite actions
            // that would be one mis-tap apart.
            PopupMenuButton<String>(
              tooltip: 'More',
              color: Colors.white,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
              onSelected: (value) {
                if (value == 'block') onBlock();
              },
              icon: const Icon(Icons.more_horiz_rounded, size: 19, color: Sc.slate),
              itemBuilder: (_) => const [
                PopupMenuItem(
                  value: 'block',
                  child: Text(
                    'Block time off',
                    style: TextStyle(fontSize: 13.5, color: Sc.ink),
                  ),
                ),
              ],
            ),
          ],
        ),
        const SizedBox(height: 12),
        SizedBox(
          height: (MediaQuery.textScalerOf(context).scale(25.5) * 1.5 + 14)
              .clamp(78.0, double.infinity).toDouble(),
          child: ListView(
            scrollDirection: Axis.horizontal,
            children: [
              for (var i = 0; i < 7; i++)
                SizedBox(width: MediaQuery.textScalerOf(context).scale(14) > 20 ? 64 : 48,
                  child: _pill(start.add(Duration(days: i)))),
            ],
          ),
        ),
      ],
    );
  }

  Widget _pill(DateTime date) {
    final isSelected = isSameDay(date, selected);
    final isToday = isSameDay(date, startOfToday());

    return Semantics(button: true, selected: isSelected, label: dayLabelLong(date),
      child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 2.5),
      child: Material(
        color: isSelected ? Sc.teal900 : Colors.transparent,
        borderRadius: BorderRadius.circular(4),
        child: InkWell(
          onTap: () => onPick(date),
          borderRadius: BorderRadius.circular(4),
          child: Column(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              Text(
                ['M', 'T', 'W', 'T', 'F', 'S', 'S'][date.weekday - 1],
                style: TextStyle(
                  fontSize: 10.5,
                  fontWeight: FontWeight.w500,
                  color: isSelected ? Sc.onTealMuted : Sc.slateLight,
                ),
              ),
              const SizedBox(height: 5),
              Text(
                '${date.day}',
                style: TextStyle(
                  fontSize: 15,
                  fontWeight: FontWeight.w700,
                  color: isSelected ? Colors.white : Sc.ink,
                ),
              ),
              const SizedBox(height: 4),
              // Today keeps a marker even when another day is selected —
              // otherwise the owner loses their place in the strip.
              Container(
                width: 4,
                height: 4,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: isToday
                      ? (isSelected ? Sc.yellow : Sc.teal)
                      : Colors.transparent,
                ),
              ),
            ],
          ),
        ),
      ),
      ),
    );
  }

  Future<void> _jump(BuildContext context) async {
    final picked = await showDatePicker(
      context: context,
      initialDate: selected,
      firstDate: startOfToday().subtract(const Duration(days: 365)),
      lastDate: startOfToday().add(const Duration(days: 365)),
    );
    if (picked != null) onPick(picked);
  }
}

class _StaffFilter extends StatelessWidget {
  const _StaffFilter({required this.staff, required this.selected, required this.onPick});

  final List<StaffSummary> staff;
  final String? selected;
  final ValueChanged<String?> onPick;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      height: 48,
      child: ListView(
        scrollDirection: Axis.horizontal,
        children: [
          _chip('Everyone', selected == null, () => onPick(null)),
          for (final member in staff)
            _chip(member.name, selected == member.id, () => onPick(member.id)),
        ],
      ),
    );
  }

  Widget _chip(String label, bool active, VoidCallback onTap) {
    return Semantics(button: true, selected: active, child: Padding(
      padding: const EdgeInsets.only(right: 8),
      child: Material(
        color: active ? Sc.tealSoft : Sc.chipFill,
        borderRadius: BorderRadius.circular(9),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(9),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14),
            child: Center(
              child: Text(
                label,
                style: TextStyle(
                  fontSize: 12.5,
                  fontWeight: active ? FontWeight.w600 : FontWeight.w500,
                  color: active ? Sc.teal900 : Sc.inkMuted,
                ),
              ),
            ),
          ),
        ),
      ),
    ));
  }
}

/// The appointments and blocks for whichever day is selected.
///
/// Shared with the Today tab: they are the same list asked about different days,
/// and two implementations would drift the moment one grew a status the other
/// did not draw.
class DayAgenda extends StatelessWidget {
  const DayAgenda({super.key, required this.controller, this.emptyState, this.header});

  final CalendarController controller;

  /// Today has a richer empty state — it is the screen an owner opens on day one.
  final Widget? emptyState;
  final Widget? header;

  @override
  Widget build(BuildContext context) {
    final entries = controller.entries;
    final blocks = controller.blocks;
    final staffNames = {for (final s in controller.staffList) s.id: s.name};
    Widget? state;
    if (controller.loading && controller.view == null) {
      state = const Padding(padding: EdgeInsets.symmetric(vertical: 60),
        child: Center(child: CircularProgressIndicator(color: Sc.teal)));
    } else if (controller.error != null && controller.view == null) {
      state = _Failed(message: controller.error!.message, onRetry: () => controller.load());
    } else if (entries.isEmpty && blocks.isEmpty) {
      state = Padding(padding: const EdgeInsets.symmetric(vertical: 40),
        child: emptyState ?? const _NothingOn());
    }
    return RefreshIndicator(
      color: Sc.teal,
      onRefresh: () => controller.load(quiet: true),
      child: CustomScrollView(
        physics: const AlwaysScrollableScrollPhysics(),
        slivers: [
          if (header != null) SliverToBoxAdapter(child: header),
          if (state != null) SliverToBoxAdapter(child: state)
          else SliverList(delegate: SliverChildBuilderDelegate((context, index) {
            if (index >= entries.length) {
              final block = blocks[index - entries.length];
              return Padding(padding: const EdgeInsets.only(top: 12), child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                if (controller.rangeDays > 1) Padding(padding: const EdgeInsets.only(bottom: 8), child: Text(dayLabelLong(block.startsAt), style: const TextStyle(fontWeight: FontWeight.w600))),
                BlockCard(
                block: block,
                staffName: block.staffId == null ? null : staffNames[block.staffId],
                onRemove: () => _removeBlock(context, controller, block)),
              ]));
            }
            final entry = entries[index];
            return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              if (controller.rangeDays > 1 && (index == 0 || !isSameDay(entries[index - 1].startsAt, entry.startsAt))) Padding(padding: const EdgeInsets.only(top: 16, bottom: 8), child: Text(dayLabelLong(entry.startsAt), style: const TextStyle(fontWeight: FontWeight.w600))),
              AppointmentCard(entry: entry, onTap: () => showBookingSheet(context, controller: controller, entry: entry)),
            ]);
          }, childCount: entries.length + blocks.length)),
          const SliverToBoxAdapter(child: SizedBox(height: 160)),
        ],
      ),
    );
  }

}

/// Lifting a block.
///
/// Confirmed, because the opposite of blocking is offering: removing one puts
/// that time back in front of customers immediately, and an accidental tap on a
/// Friday marked off for a funeral is not a small mistake.
Future<void> _removeBlock(
  BuildContext context,
  CalendarController controller,
  CalendarBlock block,
) async {
  final ok = await showDialog<bool>(
    context: context,
    builder: (dialogContext) => AlertDialog(
      backgroundColor: Colors.white,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
      title: const Text(
        'Unblock this time?',
        style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700, color: Sc.ink),
      ),
      content: const Text(
        'Customers will be offered these slots again straight away.',
        style: TextStyle(fontSize: 13.5, color: Sc.inkMuted, height: 1.5),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(dialogContext).pop(false),
          child: const Text('Keep blocked', style: TextStyle(color: Sc.slate, fontSize: 12.5)),
        ),
        TextButton(
          onPressed: () => Navigator.of(dialogContext).pop(true),
          child: const Text(
            'Unblock',
            style: TextStyle(color: Sc.teal, fontSize: 12.5, fontWeight: FontWeight.w600),
          ),
        ),
      ],
    ),
  );
  if (ok != true) return;

  final failure = await controller.removeBlock(block);
  if (failure == null || !context.mounted) return;

  ScaffoldMessenger.of(context).showSnackBar(
    SnackBar(
      behavior: SnackBarBehavior.floating,
      backgroundColor: Sc.dangerTitle,
      content: Text(failure.message),
    ),
  );
}

class _NothingOn extends StatelessWidget {
  const _NothingOn();

  @override
  Widget build(BuildContext context) {
    return const Column(
      children: [
        Icon(Icons.event_available_outlined, size: 34, color: Sc.slateFaint),
        SizedBox(height: 14),
        Text(
          'Nothing booked',
          style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: Sc.inkMuted),
        ),
        SizedBox(height: 6),
        Text(
          'A free day, or one nobody has found yet.',
          style: TextStyle(fontSize: 13, color: Sc.slate),
        ),
      ],
    );
  }
}

class _Failed extends StatelessWidget {
  const _Failed({required this.message, required this.onRetry});

  final String message;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(Icons.cloud_off_rounded, size: 32, color: Sc.slateFaint),
          const SizedBox(height: 14),
          Text(
            message,
            textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 13.5, color: Sc.slate, height: 1.5),
          ),
          const SizedBox(height: 16),
          TextButton(
            onPressed: onRetry,
            child: const Text(
              'Try again',
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                letterSpacing: 0,
                color: Sc.teal,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _WeekAgenda extends StatelessWidget {
  const _WeekAgenda({required this.date, this.staffId});
  final DateTime date;
  final String? staffId;
  @override
  Widget build(BuildContext context) {
    final auth = context.read<AuthController>();
    return ChangeNotifierProvider(create: (_) => CalendarController(api: auth.api, businessId: auth.business!.id, rangeDays: 7)..selectedDay = date
        ..staffFilter = staffId,
      child: Scaffold(backgroundColor: Sc.paper, appBar: AppBar(title: const Text('Seven-day agenda')), body: const Padding(padding: EdgeInsets.all(22), child: CalendarTab())));
  }
}
