import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../api/api_client.dart';
import '../api/briefing_models.dart';
import '../api/growth_models.dart';
import '../format.dart';
import '../state/auth_controller.dart';
import '../state/calendar_controller.dart';
import '../theme.dart';
import '../widgets/owner_report_widgets.dart';
import '../widgets/sc_button.dart';
import 'analytics_screen.dart';
import 'campaign_screen.dart';
import 'tabs/calendar_tab.dart';

/// Dashboard suggestions open existing screens; they never execute a send.
Widget? briefingActionScreen(BriefingAction action) {
  try {
    final uri = Uri.tryParse(action.href);
    if (uri == null || uri.hasScheme || uri.hasAuthority || uri.hasFragment) {
      return null;
    }
    final query = uri.queryParameters;
    if (uri.path == '/analytics' && query.isEmpty) {
      return const AnalyticsScreen();
    }
    if (uri.path == '/grow/broadcast' &&
        query.length == 1 &&
        uri.queryParametersAll['audience']?.length == 1) {
      return switch (query['audience']) {
        'lapsed' => const CampaignScreen(),
        'at_risk' => const CampaignScreen(audience: CampaignAudience.atRisk),
        _ => null,
      };
    }
    if (uri.path == '/appointments' && query.isEmpty) {
      return const _BriefingCalendarScreen();
    }
    if (uri.path != '/calendar' ||
        query.keys.any((key) => !['date', 'view'].contains(key)) ||
        uri.queryParametersAll.values.any((values) => values.length != 1) ||
        (query['view'] != null && query['view'] != 'day')) {
      return null;
    }
    final date = query['date'];
    if (date == null) return const _BriefingCalendarScreen();
    if (!RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(date)) return null;
    final parsed = DateTime.tryParse(date);
    if (parsed == null || isoDate(parsed) != date) return null;
    return _BriefingCalendarScreen(date: parsed);
  } on FormatException {
    return null;
  }
}

/// The labels for the Learning Layer's settings (backend agent/learning.ts).
const _frequencyLabels = {
  'auto': 'Automatic (learns from what you open)',
  'daily': 'Every day',
  'notable': 'Only when something’s notable',
};
const _detailLabels = {
  'auto': 'Automatic',
  'short': 'Short',
  'full': 'Full',
};

/// A notification older than this is not the one that was just tapped.
const _pushReceiptWindow = Duration(hours: 12);

class BriefingsScreen extends StatefulWidget {
  /// [fromPush]: opened by tapping a briefing notification. The newest recent
  /// unread briefing is then recorded as opened from the notification — the
  /// Learning Layer's signal that the owner does read them. [pushBriefingId]
  /// names the briefing the notification was about; without it (an older
  /// push) the newest recent unread one is assumed.
  const BriefingsScreen({super.key, this.fromPush = false, this.pushBriefingId});
  final bool fromPush;
  final String? pushBriefingId;
  @override
  State<BriefingsScreen> createState() => _BriefingsScreenState();
}

class _BriefingsScreenState extends State<BriefingsScreen> {
  BriefingFeed? _feed;
  ApiException? _error;
  bool _loading = true, _saving = false;
  String? _reading;
  int _version = 0;
  bool _pushReceiptSent = false;

  /// Bumped after every save, so the pickers rebuild from the stored settings
  /// even when a failed save never produced an intermediate frame.
  int _revision = 0;
  final _expanded = <String>{};
  final _settingsKey = GlobalKey();
  bool get _busy => _loading || _saving || _reading != null;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    if (_saving || _reading != null) return;
    final version = ++_version;
    setState(() {
      _loading = true;
      _error = null;
    });
    final auth = context.read<AuthController>();
    try {
      final feed = await auth.api.briefings(auth.business!.id);
      if (!mounted || version != _version) return;
      setState(() {
        _feed = feed;
        _loading = false;
      });
      _recordPushOpen(feed);
    } on ApiException catch (err) {
      if (!mounted || version != _version) return;
      setState(() {
        _error = err;
        _loading = false;
      });
    }
  }

  /// Once per screen: the notification tapped was about the newest briefing.
  void _recordPushOpen(BriefingFeed feed) {
    if (!widget.fromPush || _pushReceiptSent || feed.briefings.isEmpty) return;
    _pushReceiptSent = true;
    final named = widget.pushBriefingId;
    final Briefing newest;
    if (named != null) {
      final match = feed.briefings.where((b) => b.id == named);
      if (match.isEmpty || match.first.readAt != null) return;
      newest = match.first;
    } else {
      newest = feed.briefings.first;
      if (newest.readAt != null ||
          DateTime.now().difference(newest.scheduledFor) > _pushReceiptWindow) {
        return;
      }
    }
    final auth = context.read<AuthController>();
    // Quiet on failure: a lost receipt must not put an error over the briefing.
    auth.api
        .markBriefingRead(auth.business!.id, newest.id, via: 'push')
        .then((_) => mounted ? _load() : null)
        .catchError((Object _) => null);
  }

  /// "Show more" and links followed: signals, recorded quietly and once.
  Future<void> _engage(Briefing briefing, String event) async {
    final auth = context.read<AuthController>();
    try {
      await auth.api.recordBriefingEngagement(
        auth.business!.id,
        briefing.id,
        event,
      );
    } on ApiException {
      return;
    }
    if (mounted && briefing.readAt == null) await _load();
  }

  void _expand(Briefing briefing) {
    setState(() => _expanded.add(briefing.id));
    _engage(briefing, 'expanded');
  }

  Future<void> _showSettings() async {
    final target = _settingsKey.currentContext;
    if (target == null) return;
    await Scrollable.ensureVisible(
      target,
      duration: const Duration(milliseconds: 300),
    );
  }

  Future<void> _save({
    bool? enabled,
    int? hour,
    String? frequency,
    String? detail,
  }) async {
    if (_busy) return;
    setState(() {
      _saving = true;
      _error = null;
    });
    final auth = context.read<AuthController>();
    try {
      await auth.api.updateAgentSettings(
        auth.business!.id,
        enabled: enabled,
        hour: hour,
        frequency: frequency,
        detail: detail,
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Briefing settings updated')),
      );
    } on ApiException catch (err) {
      if (!mounted) return;
      setState(() {
        _error = err;
        _saving = false;
        _revision++;
      });
      return;
    }
    if (!mounted) return;
    setState(() {
      _saving = false;
      _revision++;
    });
    await _load();
  }

  Future<void> _markRead(Briefing briefing) async {
    if (_busy || briefing.readAt != null) return;
    setState(() {
      _reading = briefing.id;
      _error = null;
    });
    final auth = context.read<AuthController>();
    try {
      await auth.api.markBriefingRead(auth.business!.id, briefing.id);
    } on ApiException catch (err) {
      if (!mounted) return;
      setState(() {
        _error = err;
        _reading = null;
      });
      return;
    }
    if (!mounted) return;
    setState(() => _reading = null);
    await _load();
  }

  Future<void> _open(Briefing briefing, Widget screen) async {
    if (_busy) return;
    // Following a link is reading it, and the strongest signal there is.
    await _engage(briefing, 'acted');
    if (!mounted) return;
    // A failed read receipt does not prevent the owner seeing their diary.
    await Navigator.of(context)
        .push(MaterialPageRoute<void>(builder: (_) => screen));
  }

  @override
  Widget build(BuildContext context) {
    final feed = _feed;
    final timezone = context.read<AuthController>().business!.timezone;
    final disabled = _busy || _error != null;
    return OwnerReportPage(
      title: 'Briefings',
      loading: _loading,
      error: _error,
      onRefresh: _load,
      children: [
        if (feed != null) ...[
          ReportSection(
            key: _settingsKey,
            title: 'Summaries on your phone',
            children: [
              SwitchListTile.adaptive(
                contentPadding: EdgeInsets.zero,
                title: const Text('Daily summaries and alerts'),
                subtitle: const Text(
                  'Daily briefing, Monday summary and threshold alerts. Turning this off keeps your existing history.',
                ),
                value: feed.settings.enabled,
                onChanged: disabled
                    ? null
                    : (enabled) => _save(enabled: enabled),
              ),
              DropdownButtonFormField<int>(
                key: ValueKey('hour:${feed.settings.hour}:$_saving:$_revision'),
                initialValue: feed.settings.hour,
                decoration: const InputDecoration(
                  labelText: 'Morning briefing time',
                ),
                items: [
                  for (var hour = 5; hour <= 11; hour++)
                    DropdownMenuItem(value: hour, child: Text('$hour:00 AM')),
                ],
                onChanged: disabled || !feed.settings.enabled
                    ? null
                    : (hour) {
                        if (hour != null && hour != feed.settings.hour) {
                          _save(hour: hour);
                        }
                      },
              ),
              const SizedBox(height: 12),
              DropdownButtonFormField<String>(
                key: ValueKey(
                  'frequency:${feed.settings.frequency}:$_saving:$_revision',
                ),
                initialValue: feed.settings.frequency,
                isExpanded: true,
                decoration: const InputDecoration(
                  labelText: 'Morning summary',
                ),
                items: [
                  for (final entry in _frequencyLabels.entries)
                    DropdownMenuItem(
                      value: entry.key,
                      child: Text(entry.value, overflow: TextOverflow.ellipsis),
                    ),
                ],
                onChanged: disabled || !feed.settings.enabled
                    ? null
                    : (value) {
                        if (value != null &&
                            value != feed.settings.frequency) {
                          _save(frequency: value);
                        }
                      },
              ),
              const SizedBox(height: 12),
              DropdownButtonFormField<String>(
                key: ValueKey(
                  'detail:${feed.settings.detail}:$_saving:$_revision',
                ),
                initialValue: feed.settings.detail,
                decoration: const InputDecoration(labelText: 'Detail'),
                items: [
                  for (final entry in _detailLabels.entries)
                    DropdownMenuItem(value: entry.key, child: Text(entry.value)),
                ],
                onChanged: disabled || !feed.settings.enabled
                    ? null
                    : (value) {
                        if (value != null && value != feed.settings.detail) {
                          _save(detail: value);
                        }
                      },
              ),
              if (_learningSummary(feed.settings) case final String summary)
                Padding(
                  padding: const EdgeInsets.only(top: 12),
                  child: Text(
                    summary,
                    style: const TextStyle(color: Sc.slate),
                  ),
                ),
              const SizedBox(height: 12),
              Text(
                'Times follow your business timezone: $timezone. Allow app notifications to receive briefings on this device.',
                style: const TextStyle(color: Sc.slate),
              ),
              if (_saving)
                const Padding(
                  padding: EdgeInsets.all(12),
                  child: Center(
                    child: CircularProgressIndicator(color: Sc.teal),
                  ),
                ),
            ],
          ),
          ReportSection(
            title: 'Latest briefings',
            children: [
              if (feed.settings.learning?.notice case final String notice)
                Container(
                  margin: const EdgeInsets.only(bottom: 12),
                  padding: const EdgeInsets.fromLTRB(14, 12, 6, 6),
                  decoration: BoxDecoration(
                    color: Sc.tealSoft,
                    borderRadius: BorderRadius.circular(12),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(notice),
                      Align(
                        alignment: Alignment.centerRight,
                        child: TextButton(
                          onPressed: _showSettings,
                          child: const Text('Change'),
                        ),
                      ),
                    ],
                  ),
                ),
              Text(
                '${feed.unread} unread across your history',
                style: const TextStyle(color: Sc.slate),
              ),
              if (feed.briefings.isEmpty)
                Padding(
                  padding: const EdgeInsets.only(top: 16),
                  child: Text(
                    feed.settings.enabled
                        ? 'No briefings yet. The next eligible briefing arrives at ${feed.settings.hour}:00 AM in your business timezone.'
                        : 'Briefings are paused. Enable them to receive future summaries and alerts.',
                  ),
                ),
              for (final briefing in feed.briefings)
                Padding(
                  padding: const EdgeInsets.only(top: 24),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Wrap(
                        spacing: 12,
                        runSpacing: 8,
                        children: [
                          Text(
                            switch (briefing.kind) {
                              'daily' => 'Daily summary',
                              'weekly' => 'Weekly summary',
                              _ => 'Needs attention',
                            },
                            style: const TextStyle(
                              fontWeight: FontWeight.w600,
                              color: Sc.slate,
                            ),
                          ),
                          if (briefing.readAt == null)
                            const Text(
                              'Unread',
                              style: TextStyle(
                                color: Sc.teal,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                        ],
                      ),
                      Text(
                        '${dayLabel(businessTime(briefing.scheduledFor, timezone: timezone))} · ${hhmm(businessTime(briefing.scheduledFor, timezone: timezone))}',
                        style: const TextStyle(color: Sc.slate),
                      ),
                      const SizedBox(height: 10),
                      Text(
                        briefing.headline,
                        style: const TextStyle(
                          fontSize: 19,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      const SizedBox(height: 8),
                      Text(
                        _expanded.contains(briefing.id)
                            ? briefing.fullText
                            : briefing.preview,
                      ),
                      if (briefing.folded && !_expanded.contains(briefing.id))
                        Align(
                          alignment: Alignment.centerLeft,
                          child: TextButton(
                            onPressed: () => _expand(briefing),
                            child: const Text('Show more'),
                          ),
                        ),
                      const SizedBox(height: 12),
                      Text(
                        briefing.phrasedBy == 'template'
                            ? 'Written from your numbers'
                            : 'Written by Scalivo',
                        style: const TextStyle(color: Sc.slate),
                      ),
                      for (final action in briefing.actions)
                        if (briefingActionScreen(action)
                            case final Widget screen)
                          TextButton(
                            onPressed: disabled
                                ? null
                                : () => _open(briefing, screen),
                            child: Text(action.label),
                          ),
                      if (briefing.readAt == null)
                        ScButton(
                          label: 'Mark as read',
                          loading: _reading == briefing.id,
                          loadingLabel: 'Saving',
                          onPressed: disabled
                              ? null
                              : () => _markRead(briefing),
                        ),
                      const SizedBox(height: 16),
                      const Divider(),
                    ],
                  ),
                ),
              if (feed.briefings.length == 20)
                const Text(
                  'Showing the latest 20 briefings.',
                  style: TextStyle(color: Sc.slate),
                ),
            ],
          ),
        ],
      ],
    );
  }
}

/// "Last 30 days: you opened 4 of 20, 3 from notifications." Null with no history.
String? _learningSummary(AgentSettings settings) {
  final learning = settings.learning;
  if (learning == null || learning.engagement.sent == 0) return null;
  final stats = learning.engagement;
  final parts = [
    'Last ${stats.days} days: you opened ${stats.opened} of ${stats.sent}'
        '${stats.fromPush > 0 ? ', ${stats.fromPush} from notifications' : ''}.',
  ];
  if (settings.frequency == 'auto' || settings.detail == 'auto') {
    parts.add(
      'Right now: ${learning.cadence == 'notable' ? 'only mornings with something to act on' : 'every morning'}'
      ', ${learning.detail == 'short' ? 'short' : 'in full'}.',
    );
  }
  return parts.join(' ');
}

class _BriefingCalendarScreen extends StatelessWidget {
  const _BriefingCalendarScreen({this.date});
  final DateTime? date;
  @override
  Widget build(BuildContext context) {
    final auth = context.read<AuthController>();
    return ChangeNotifierProvider(
      create: (_) {
        final controller = CalendarController(
          api: auth.api,
          businessId: auth.business!.id,
        );
        if (date != null) controller.selectedDay = date!;
        return controller;
      },
      child: Scaffold(
        backgroundColor: Sc.paper,
        appBar: AppBar(
          title: const Text('Calendar'),
          backgroundColor: Sc.paper,
          surfaceTintColor: Sc.paper,
        ),
        body: const Padding(padding: EdgeInsets.all(22), child: CalendarTab()),
      ),
    );
  }
}
