import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import '../api/api_client.dart';
import '../api/models.dart';
import '../state/auth_controller.dart';
import 'local_notifications.dart';
import 'reminder_scheduler.dart';
import 'reminder_settings.dart';

/// Keeps this phone's scheduled reminders in step with the calendar.
///
/// Reschedules (debounced) on sign-in, on returning to the app, after any
/// booking change made in the app, when a booking push arrives while the app is
/// open, when the settings change, and when the business list changes. Cancels
/// everything on sign-out or session expiry.
///
/// Not scheduled at all when "Remember me" was off: that is a shared phone, and
/// a reminder naming a customer must not outlive the session that knew them.
///
/// Limitation: a booking made while the app is closed gets its reminder the
/// next time the app opens. The new-booking push covers the gap.
class ReminderCoordinator with WidgetsBindingObserver {
  ReminderCoordinator._(
    this._auth,
    this._settings,
    this._scheduler,
    this._sessionPersisted,
    this._debounce,
    Stream<Map<String, String>>? pushEvents,
  ) {
    _auth.addListener(_onAuth);
    _settings.addListener(_onSettings);
    _push = pushEvents?.listen(_onPush);
    WidgetsBinding.instance.addObserver(this);
    unawaited(_settings.load());
    _onAuth();
  }

  /// Starts keeping reminders in step for the signed-in owner.
  ///
  /// [pushEvents] is the data of FCM messages that arrive while the app is open
  /// (`PushService.foregroundData`).
  static ReminderCoordinator attach({
    required AuthController auth,
    required ApiClient api,
    Stream<Map<String, String>>? pushEvents,
    ReminderSettings? settings,
    LocalNotifications? notifications,
    Future<bool> Function()? sessionPersisted,
    Duration debounce = const Duration(seconds: 2),
  }) {
    _active?.dispose();
    return _active = ReminderCoordinator._(
      auth,
      settings ?? ReminderSettings(),
      ReminderScheduler(api: api, notifications: notifications ?? PluginLocalNotifications()),
      sessionPersisted ?? _tokenIsStored,
      debounce,
      pushEvents,
    );
  }

  static ReminderCoordinator? _active;

  /// The running coordinator, for the settings card.
  static ReminderCoordinator? get active => _active;

  /// Call after any booking change made in the app.
  static void bookingsChanged() => _active?.requestSync();

  /// "Remember me" stores the session token; unchecked, it is never written.
  static Future<bool> _tokenIsStored() async {
    try {
      return await const FlutterSecureStorage().read(key: 'scalivo.jwt') != null;
    } catch (_) {
      return false;
    }
  }

  final AuthController _auth;
  final ReminderSettings _settings;
  final ReminderScheduler _scheduler;
  final Future<bool> Function() _sessionPersisted;
  final Duration _debounce;
  StreamSubscription<Map<String, String>>? _push;
  Timer? _timer;
  bool _disposed = false;
  AuthStatus? _status;
  String? _businessesKey;

  ReminderSettings get settings => _settings;

  void _onAuth() {
    final status = _auth.status;
    final key = _auth.me?.businesses.map((b) => '${b.id}@${b.timezone}').join(',');
    final changed = status != _status || key != _businessesKey;
    _status = status;
    _businessesKey = key;
    if (!changed) return;
    if (status == AuthStatus.signedOut) {
      _timer?.cancel();
      unawaited(_scheduler.cancelAll());
    } else if (status == AuthStatus.signedIn) {
      requestSync();
    }
  }

  void _onSettings() => requestSync();

  void _onPush(Map<String, String> data) {
    if ((data['kind'] ?? '').startsWith('booking.')) requestSync();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) requestSync();
  }

  /// Reschedules after a short quiet period, so a burst of changes costs one sync.
  void requestSync() {
    if (_disposed || kIsWeb) return;
    _timer?.cancel();
    _timer = Timer(_debounce, () => unawaited(syncNow()));
  }

  /// Reschedules now. Returns what was scheduled.
  Future<List<ScheduledReminder>> syncNow() async {
    final me = _auth.me;
    if (_disposed || kIsWeb || _auth.status != AuthStatus.signedIn || me == null) return const [];
    await _settings.load();
    if (!await _sessionPersisted()) {
      await _scheduler.cancelAll();
      return const [];
    }
    final Me current = me;
    final plan = await _scheduler.sync(me: current, prefs: _settings.value);
    // Signed out while fetching: the session is gone, so are its reminders.
    if (_auth.status != AuthStatus.signedIn) await _scheduler.cancelAll();
    return plan;
  }

  void dispose() {
    if (_disposed) return;
    _disposed = true;
    _timer?.cancel();
    unawaited(_push?.cancel());
    _auth.removeListener(_onAuth);
    _settings.removeListener(_onSettings);
    WidgetsBinding.instance.removeObserver(this);
    if (identical(_active, this)) _active = null;
  }
}
