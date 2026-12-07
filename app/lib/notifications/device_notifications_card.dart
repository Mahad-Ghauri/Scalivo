import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../format.dart';
import '../theme.dart';
import 'local_notifications.dart';
import 'reminder_coordinator.dart';
import 'reminder_settings.dart';

/// "Notifications on this phone": whether this app may notify, and the
/// reminders this phone schedules for itself (reminder_scheduler.dart).
///
/// Distinct from the "Reminders" card, which is the WhatsApp reminders the
/// business sends its customers. Everything here stays on this device.
class DeviceNotificationsCard extends StatefulWidget {
  const DeviceNotificationsCard({super.key, this.settings, this.notifications});

  /// Defaults to the running coordinator's, so a change reschedules at once.
  final ReminderSettings? settings;
  final LocalNotifications? notifications;

  @override
  State<DeviceNotificationsCard> createState() => _DeviceNotificationsCardState();
}

class _DeviceNotificationsCardState extends State<DeviceNotificationsCard> with WidgetsBindingObserver {
  late final ReminderSettings _settings =
      widget.settings ?? ReminderCoordinator.active?.settings ?? ReminderSettings();
  late final LocalNotifications _notifications = widget.notifications ?? PluginLocalNotifications();

  NotificationPermission _permission = NotificationPermission.unknown;
  bool _exact = true;
  bool _askedAndDenied = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _settings.addListener(_changed);
    unawaited(_settings.load());
    unawaited(_refreshStatus());
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _settings.removeListener(_changed);
    super.dispose();
  }

  void _changed() {
    if (mounted) setState(() {});
  }

  /// Back from the system settings screen: the answer may have changed there.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) unawaited(_refreshStatus());
  }

  Future<void> _refreshStatus() async {
    if (kIsWeb) return;
    NotificationPermission permission;
    bool exact;
    try {
      permission = await _notifications.permission();
      exact = await _notifications.canScheduleExact();
    } catch (_) {
      return;
    }
    if (!mounted) return;
    setState(() {
      _permission = permission;
      _exact = exact;
    });
  }

  Future<void> _turnOn() async {
    NotificationPermission result;
    try {
      result = await _notifications.requestPermission();
    } catch (_) {
      result = NotificationPermission.denied;
    }
    if (!mounted) return;
    setState(() {
      _permission = result;
      _askedAndDenied = result != NotificationPermission.granted;
    });
    if (result == NotificationPermission.granted) ReminderCoordinator.bookingsChanged();
  }

  Future<void> _allowExact() async {
    try {
      await _notifications.requestExact();
    } catch (_) {}
    await _refreshStatus();
    ReminderCoordinator.bookingsChanged();
  }

  Future<void> _pickMorningTime(ReminderPrefs prefs) async {
    final picked = await showTimePicker(
      context: context,
      initialTime: TimeOfDay(hour: prefs.morningMinutes ~/ 60, minute: prefs.morningMinutes % 60),
      helpText: 'Morning list time',
    );
    if (picked == null) return;
    await _settings.update(prefs.copyWith(morningMinutes: picked.hour * 60 + picked.minute));
  }

  @override
  Widget build(BuildContext context) {
    final prefs = _settings.value;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          'Notifications on this phone',
          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: Sc.ink),
        ),
        const SizedBox(height: 10),
        Container(
          decoration: const BoxDecoration(border: Border(top: BorderSide(color: Sc.divider))),
          padding: const EdgeInsets.symmetric(vertical: 16),
          child: kIsWeb
              ? const Text(
                  'Reminders on this phone work in the Android and iPhone app, not in a browser.',
                  style: TextStyle(fontSize: 13, color: Sc.slate, height: 1.5),
                )
              : Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    _permissionRow(),
                    if (_permission == NotificationPermission.granted && !_exact) ...[
                      const Divider(height: 24, color: Sc.divider),
                      _exactRow(),
                    ],
                    const Divider(height: 24, color: Sc.divider),
                    _toggle(
                      label: 'Before each appointment',
                      detail: 'Who is coming, for what, and with whom.',
                      value: prefs.appointments,
                      onChanged: (on) => _settings.update(prefs.copyWith(appointments: on)),
                    ),
                    if (prefs.appointments) ...[
                      const SizedBox(height: 8),
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: [
                          for (final lead in ReminderPrefs.leadChoices)
                            ChoiceChip(
                              label: Text(leadLabel(lead)),
                              selected: prefs.leadMinutes == lead,
                              onSelected: (_) => _settings.update(prefs.copyWith(leadMinutes: lead)),
                            ),
                        ],
                      ),
                    ],
                    const Divider(height: 26, color: Sc.divider),
                    _toggle(
                      label: 'Morning list',
                      detail: "How many appointments today and who's first.",
                      value: prefs.morningList,
                      onChanged: (on) => _settings.update(prefs.copyWith(morningList: on)),
                    ),
                    if (prefs.morningList)
                      Align(
                        alignment: AlignmentDirectional.centerStart,
                        child: TextButton.icon(
                          onPressed: () => _pickMorningTime(prefs),
                          icon: const Icon(Icons.schedule_rounded, size: 18),
                          label: Text('At ${hhmm(DateTime(2000, 1, 1, prefs.morningMinutes ~/ 60, prefs.morningMinutes % 60))}'),
                        ),
                      ),
                    const Divider(height: 26, color: Sc.divider),
                    _toggle(
                      label: 'Visits not marked done',
                      detail: 'At 9 PM, if any of today’s visits still need completed or no-show.',
                      value: prefs.endOfDay,
                      onChanged: (on) => _settings.update(prefs.copyWith(endOfDay: on)),
                    ),
                    const SizedBox(height: 14),
                    const Text(
                      'These come from this phone, using business time. A booking made while the '
                      'app is closed gets its reminder the next time you open the app. You still '
                      'get a notification for the booking itself straight away.',
                      style: TextStyle(fontSize: 12, color: Sc.slate, height: 1.5),
                    ),
                  ],
                ),
        ),
      ],
    );
  }

  Widget _permissionRow() {
    final (label, detail, tone) = switch (_permission) {
      NotificationPermission.granted => ('On', 'This phone can show Scalivo notifications.', Sc.teal),
      NotificationPermission.denied => (
        'Off',
        _askedAndDenied
            ? 'Turn them on in your phone’s Settings › Apps › Scalivo › Notifications.'
            : 'You won’t see bookings, WhatsApp alerts or reminders on this phone.',
        Sc.danger,
      ),
      NotificationPermission.unknown => ('Not set', 'Allow notifications to get alerts and reminders.', Sc.slate),
    };
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Padding(
          padding: const EdgeInsets.only(top: 6),
          child: Container(width: 8, height: 8, decoration: BoxDecoration(color: tone, shape: BoxShape.circle)),
        ),
        const SizedBox(width: 11),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('Notifications: $label',
                  style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600, color: Sc.ink)),
              const SizedBox(height: 2),
              Text(detail, style: const TextStyle(fontSize: 12.5, color: Sc.slate, height: 1.4)),
            ],
          ),
        ),
        if (_permission != NotificationPermission.granted && !_askedAndDenied) ...[
          const SizedBox(width: 8),
          TextButton(onPressed: _turnOn, child: const Text('Turn on')),
        ],
      ],
    );
  }

  Widget _exactRow() {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Expanded(
          child: Text(
            'Reminders may arrive a few minutes late. Allow “Alarms & reminders” for exact timing.',
            style: TextStyle(fontSize: 13, color: Sc.inkMuted, height: 1.4),
          ),
        ),
        const SizedBox(width: 8),
        TextButton(onPressed: _allowExact, child: const Text('Allow')),
      ],
    );
  }

  Widget _toggle({
    required String label,
    required String detail,
    required bool value,
    required ValueChanged<bool> onChanged,
  }) {
    return MergeSemantics(
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(label, style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: Sc.ink)),
                const SizedBox(height: 2),
                Text(detail, style: const TextStyle(fontSize: 12.5, color: Sc.slate, height: 1.4)),
              ],
            ),
          ),
          const SizedBox(width: 10),
          Switch(
            value: value,
            activeThumbColor: Colors.white,
            activeTrackColor: Sc.teal,
            onChanged: onChanged,
          ),
        ],
      ),
    );
  }
}
