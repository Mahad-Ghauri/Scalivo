import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:timezone/timezone.dart' as tz;

import '../push/push_service.dart';

// The channel (`PushChannels.reminders`) is created at start by
// PushService.ensureChannels. Local ids start at `kLocalNotificationIdBase`;
// pushes stay below it, so cancelling "all of ours" never touches a push.

/// One notification to schedule.
@immutable
class ScheduledReminder {
  const ScheduledReminder({
    required this.id,
    required this.at,
    required this.title,
    required this.body,
    required this.payload,
  });

  final int id;
  final tz.TZDateTime at;
  final String title;
  final String body;

  /// The route a tap opens, e.g. '/appointment?businessId=…&bookingId=…&at=…'.
  final String payload;

  @override
  String toString() => 'ScheduledReminder($id, $at, $title | $body | $payload)';
}

/// Whether the owner lets this app notify them.
enum NotificationPermission { granted, denied, unknown }

/// The small part of flutter_local_notifications the reminders use, behind an
/// interface so tests can check what would be scheduled without a platform.
abstract interface class LocalNotifications {
  Future<void> schedule(ScheduledReminder reminder, {required bool exact});
  Future<void> cancel(int id);

  /// Ids of notifications still waiting to fire.
  Future<List<int>> pendingIds();

  /// Android 12+: whether exact alarms are allowed. Elsewhere always true.
  Future<bool> canScheduleExact();
  Future<void> requestExact();

  Future<NotificationPermission> permission();

  /// Shows the system prompt where the platform still allows one.
  Future<NotificationPermission> requestPermission();
}

/// The real implementation. Every call is guarded: a notification that fails to
/// schedule must never break the screen that triggered it.
///
/// It does not call `initialize`: PushService.ensureChannels does that once at
/// start, and a second call would replace its tap handler.
class PluginLocalNotifications implements LocalNotifications {
  PluginLocalNotifications([FlutterLocalNotificationsPlugin? plugin])
    : _plugin = plugin ?? FlutterLocalNotificationsPlugin();

  final FlutterLocalNotificationsPlugin _plugin;

  AndroidFlutterLocalNotificationsPlugin? get _android =>
      _plugin.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();
  IOSFlutterLocalNotificationsPlugin? get _ios =>
      _plugin.resolvePlatformSpecificImplementation<IOSFlutterLocalNotificationsPlugin>();

  @override
  Future<void> schedule(ScheduledReminder r, {required bool exact}) => _plugin.zonedSchedule(
    r.id,
    r.title,
    r.body,
    r.at,
    NotificationDetails(
      android: AndroidNotificationDetails(
        PushChannels.reminders,
        PushChannels.remindersName,
        importance: Importance.high,
        priority: Priority.high,
        category: AndroidNotificationCategory.reminder,
        styleInformation: BigTextStyleInformation(r.body),
      ),
      iOS: const DarwinNotificationDetails(interruptionLevel: InterruptionLevel.timeSensitive),
    ),
    androidScheduleMode: exact
        ? AndroidScheduleMode.exactAllowWhileIdle
        : AndroidScheduleMode.inexactAllowWhileIdle,
    payload: r.payload,
  );

  @override
  Future<void> cancel(int id) => _plugin.cancel(id);

  @override
  Future<List<int>> pendingIds() async =>
      (await _plugin.pendingNotificationRequests()).map((r) => r.id).toList();

  @override
  Future<bool> canScheduleExact() async {
    final android = _android;
    if (android == null) return true;
    return await android.canScheduleExactNotifications() ?? false;
  }

  @override
  Future<void> requestExact() async => _android?.requestExactAlarmsPermission();

  @override
  Future<NotificationPermission> permission() async {
    final android = _android;
    if (android != null) {
      final on = await android.areNotificationsEnabled();
      return on == null ? NotificationPermission.unknown : (on ? NotificationPermission.granted : NotificationPermission.denied);
    }
    final ios = _ios;
    if (ios != null) {
      final options = await ios.checkPermissions();
      if (options == null) return NotificationPermission.unknown;
      return options.isEnabled ? NotificationPermission.granted : NotificationPermission.denied;
    }
    return NotificationPermission.unknown;
  }

  @override
  Future<NotificationPermission> requestPermission() async {
    final android = _android;
    if (android != null) {
      final ok = await android.requestNotificationsPermission();
      return ok == true ? NotificationPermission.granted : NotificationPermission.denied;
    }
    final ios = _ios;
    if (ios != null) {
      final ok = await ios.requestPermissions(alert: true, sound: true, badge: true);
      return ok == true ? NotificationPermission.granted : NotificationPermission.denied;
    }
    return NotificationPermission.unknown;
  }
}
