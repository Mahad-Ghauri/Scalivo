import 'dart:async';

import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../api/api_client.dart';
import '../api/inbox_models.dart';
import '../format.dart';
import '../push/push_service.dart';
import '../state/auth_controller.dart';
import '../theme.dart';
import '../widgets/states.dart';

/// Every notification Scalivo sent this owner, for 90 days.
///
/// A push is gone once it is swiped away, and an owner with notifications off
/// never saw it at all. Tapping one here opens the same screen the push would
/// have, through the same route handling (main.dart), so the two cannot drift.
class InboxScreen extends StatefulWidget {
  const InboxScreen({super.key, this.onOpen, this.clock});

  /// Opens a notification's route. Defaults to the app's own push routing.
  final void Function(String route)? onOpen;

  /// For tests: what "today" is.
  final DateTime Function()? clock;

  @override
  State<InboxScreen> createState() => _InboxScreenState();
}

class _InboxScreenState extends State<InboxScreen> {
  final _items = <InboxNotification>[];
  String? _nextBefore;
  int _unread = 0;
  bool _loading = true, _loadingMore = false;
  ApiException? _error;
  int _version = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final version = ++_version;
    setState(() {
      _loading = _items.isEmpty;
      _error = null;
    });
    final auth = context.read<AuthController>();
    try {
      final page = await auth.api.inbox(auth.business!.id);
      if (!mounted || version != _version) return;
      setState(() {
        _items
          ..clear()
          ..addAll(page.notifications);
        _nextBefore = page.nextBefore;
        _unread = page.unread;
        _loading = false;
      });
    } on ApiException catch (err) {
      if (!mounted || version != _version) return;
      setState(() {
        _error = err;
        _loading = false;
      });
    }
  }

  Future<void> _loadMore() async {
    final before = _nextBefore;
    if (before == null || _loadingMore) return;
    final version = _version;
    setState(() => _loadingMore = true);
    final auth = context.read<AuthController>();
    try {
      final page = await auth.api.inbox(auth.business!.id, before: before);
      if (!mounted || version != _version) return;
      setState(() {
        _items.addAll(page.notifications);
        _nextBefore = page.nextBefore;
        _unread = page.unread;
      });
    } on ApiException catch (err) {
      if (!mounted) return;
      ScaffoldMessenger.maybeOf(context)?.showSnackBar(SnackBar(content: Text(err.message)));
    } finally {
      if (mounted) setState(() => _loadingMore = false);
    }
  }

  /// Optimistic: the dot goes at once, and comes back if the server refuses.
  Future<void> _markRead(List<InboxNotification> items, {bool all = false}) async {
    final unread = items.where((n) => !n.read).toList();
    if (unread.isEmpty && !all) return;
    setState(() {
      for (final n in unread) {
        n.read = true;
      }
      _unread = all ? 0 : (_unread - unread.length).clamp(0, _unread);
    });
    final auth = context.read<AuthController>();
    try {
      final count = await auth.api.markInboxRead(auth.business!.id, ids: all ? null : [for (final n in unread) n.id]);
      if (mounted) setState(() => _unread = count);
    } on ApiException catch (err) {
      if (!mounted) return;
      setState(() {
        for (final n in unread) {
          n.read = false;
        }
        _unread += unread.length;
      });
      ScaffoldMessenger.maybeOf(context)?.showSnackBar(SnackBar(content: Text(err.message)));
    }
  }

  void _open(InboxNotification notification) {
    unawaited(_markRead([notification]));
    final route = PushService.notificationRoute(notification.pushData(context.read<AuthController>().business!.id));
    if (route == null) return;
    (widget.onOpen ?? PushService.openRoute)(route);
  }

  @override
  Widget build(BuildContext context) {
    final timezone = context.read<AuthController>().business?.timezone ?? 'Asia/Karachi';
    final now = businessTime((widget.clock ?? DateTime.now)(), timezone: timezone);
    final groups = <String, List<InboxNotification>>{};
    for (final n in _items) {
      groups.putIfAbsent(_group(businessTime(n.createdAt, timezone: timezone), now), () => []).add(n);
    }

    return Scaffold(
      backgroundColor: Sc.paper,
      appBar: AppBar(
        title: const Text('Notifications'),
        backgroundColor: Sc.paper,
        surfaceTintColor: Sc.paper,
        actions: [
          if (_unread > 0)
            TextButton(
              onPressed: () => _markRead(_items, all: true),
              child: const Text('Mark all read', style: TextStyle(color: Sc.teal, fontWeight: FontWeight.w600)),
            ),
        ],
      ),
      body: _loading
          ? const LoadingState()
          : _error != null && _items.isEmpty
          ? ErrorState(onRetry: _load, message: _error!.message)
          : RefreshIndicator(
              color: Sc.teal,
              onRefresh: _load,
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 40),
                children: [
                  if (_error != null) ErrorState(onRetry: _load, message: _error!.message, centered: false),
                  if (_items.isEmpty)
                    const EmptyState(
                      icon: Icons.notifications_none_rounded,
                      title: 'Nothing yet',
                      message: 'New bookings, cancellations, reviews and WhatsApp alerts will show up here.',
                    ),
                  for (final entry in groups.entries) ...[
                    Padding(
                      padding: const EdgeInsets.fromLTRB(8, 18, 8, 6),
                      child: Text(entry.key,
                          style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: Sc.slate)),
                    ),
                    for (final n in entry.value)
                      _NotificationTile(
                        notification: n,
                        time: _timeLabel(businessTime(n.createdAt, timezone: timezone), entry.key),
                        onTap: () => _open(n),
                      ),
                  ],
                  if (_nextBefore != null)
                    Padding(
                      padding: const EdgeInsets.only(top: 12),
                      child: Center(
                        child: _loadingMore
                            ? const LoadingState(label: 'Loading more')
                            : TextButton(onPressed: _loadMore, child: const Text('Show older')),
                      ),
                    ),
                ],
              ),
            ),
    );
  }
}

const _today = 'Today', _yesterday = 'Yesterday', _earlier = 'Earlier';

String _group(DateTime local, DateTime now) {
  final days = DateTime.utc(now.year, now.month, now.day)
      .difference(DateTime.utc(local.year, local.month, local.day))
      .inDays;
  if (days <= 0) return _today;
  if (days == 1) return _yesterday;
  return _earlier;
}

String _timeLabel(DateTime local, String group) => group == _earlier ? '${dayLabel(local)} · ${hhmm(local)}' : hhmm(local);

/// What the notification is about, at a glance.
IconData inboxIcon(InboxNotification n) {
  final kind = n.kind ?? '';
  if (n.channel == PushChannels.sessionHealth) {
    return kind == 'session.restored' ? Icons.wifi_rounded : Icons.wifi_off_rounded;
  }
  if (n.channel == PushChannels.briefings) return Icons.wb_sunny_outlined;
  if (kind.startsWith('review.')) return Icons.star_outline_rounded;
  if (kind.startsWith('deposit.') || kind == 'booking.deposit_paid') return Icons.payments_outlined;
  if (kind.startsWith('customer.')) return Icons.chat_bubble_outline_rounded;
  if (kind.startsWith('campaign.')) return Icons.campaign_outlined;
  if (kind.startsWith('followup.')) return Icons.people_outline_rounded;
  if (kind == 'booking.cancelled' || kind.endsWith('expired')) return Icons.event_busy_outlined;
  if (kind.startsWith('booking.')) return Icons.event_available_outlined;
  if (n.channel == PushChannels.account) return Icons.receipt_long_outlined;
  return Icons.notifications_none_rounded;
}

class _NotificationTile extends StatelessWidget {
  const _NotificationTile({required this.notification, required this.time, required this.onTap});

  final InboxNotification notification;
  final String time;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final n = notification;
    final alarm = n.channel == PushChannels.sessionHealth && n.kind != 'session.restored';
    return Semantics(
      label: n.read ? null : 'Unread',
      child: InkWell(
        borderRadius: BorderRadius.circular(Sc.boxRadius),
        onTap: onTap,
        child: Container(
          margin: const EdgeInsets.only(bottom: 8),
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: n.read ? Colors.white : Sc.tealSurface,
            borderRadius: BorderRadius.circular(Sc.boxRadius),
            border: Border.all(color: n.read ? Sc.divider : Sc.tealSoft),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                width: 38,
                height: 38,
                decoration: BoxDecoration(color: alarm ? Sc.dangerBg : Sc.tealSoft, shape: BoxShape.circle),
                alignment: Alignment.center,
                child: Icon(inboxIcon(n), size: 20, color: alarm ? Sc.danger : Sc.teal),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(n.title,
                              style: TextStyle(
                                  fontSize: 15,
                                  fontWeight: n.read ? FontWeight.w500 : FontWeight.w700,
                                  color: Sc.ink)),
                        ),
                        const SizedBox(width: 8),
                        Text(time, style: const TextStyle(fontSize: 12, color: Sc.slateLight)),
                      ],
                    ),
                    const SizedBox(height: 3),
                    Text(n.body, style: const TextStyle(fontSize: 13.5, color: Sc.inkMuted, height: 1.35)),
                  ],
                ),
              ),
              if (!n.read)
                Container(
                  key: const ValueKey('unread-dot'),
                  margin: const EdgeInsets.only(left: 8, top: 6),
                  width: 9,
                  height: 9,
                  decoration: const BoxDecoration(color: Sc.teal, shape: BoxShape.circle),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

/// The bell in the home header, with how many notifications are unread.
///
/// Refreshes when the app comes back to the foreground, when a push arrives
/// while it is open, and when the owner comes back from the inbox.
class InboxBell extends StatefulWidget {
  const InboxBell({super.key, this.pushEvents});

  /// Pushes that arrive while the app is open. Defaults to [PushService.foregroundData].
  final Stream<Map<String, String>>? pushEvents;

  @override
  State<InboxBell> createState() => _InboxBellState();
}

class _InboxBellState extends State<InboxBell> with WidgetsBindingObserver {
  int _unread = 0;
  int _version = 0;
  StreamSubscription<Map<String, String>>? _pushes;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _pushes = (widget.pushEvents ?? PushService.foregroundData).listen((_) => _refresh());
    _refresh();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    unawaited(_pushes?.cancel());
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _refresh();
  }

  Future<void> _refresh() async {
    final auth = context.read<AuthController>();
    final business = auth.business;
    if (business == null) return;
    final version = ++_version;
    try {
      final unread = await auth.api.inboxUnreadCount(business.id);
      if (mounted && version == _version) setState(() => _unread = unread);
    } on Object {
      // The badge is a hint; a failed count keeps the last one rather than nagging.
    }
  }

  Future<void> _openInbox() async {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const InboxScreen()));
    if (mounted) unawaited(_refresh());
  }

  @override
  Widget build(BuildContext context) {
    final label = _unread == 0 ? 'Notifications' : 'Notifications, $_unread unread';
    return IconButton(
      tooltip: label,
      onPressed: _openInbox,
      icon: Badge(
        isLabelVisible: _unread > 0,
        backgroundColor: Sc.yellow,
        textColor: Sc.teal900,
        label: Text(_unread > 99 ? '99+' : '$_unread'),
        child: const Icon(Icons.notifications_none_rounded, color: Colors.white, size: 26),
      ),
    );
  }
}
