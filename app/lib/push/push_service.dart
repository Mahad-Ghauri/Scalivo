import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';

import '../firebase_options.dart';

/// Android notification channel ids.
///
/// **These must stay separate, and it is not cosmetic.** Android lets a person
/// mute a channel, not a notification. If bookings and outage alerts shared one
/// channel, an owner tired of a ping for every 11pm booking would mute the
/// channel — and with it the one alert that must always land: WhatsApp is down
/// and customers cannot book. Two channels means they can silence the noise and
/// physically cannot silence the alarm.
abstract final class PushChannels {
  /// Silent, dismissible. A new booking is information, not an emergency.
  static const bookings = 'scalivo.bookings';
  static const bookingsName = 'Bookings';

  /// High priority, sound, sticky. This is the one that matters.
  static const sessionHealth = 'scalivo.session_health';
  static const sessionHealthName = 'WhatsApp connection';

  /// The agent's daily and weekly summaries, and its alerts (SPEC §11).
  ///
  /// A third channel for the same reason there is a second one: a summary arrives
  /// every single morning, which makes it the most likely thing an owner ever
  /// wants to silence. Sharing a channel with bookings would take their booking
  /// pings with it; sharing one with the alarm would be unforgivable.
  static const briefings = 'scalivo.briefings';
  static const briefingsName = 'Daily summary';

  /// Subscription renewal and payment reminders from Scalivo.
  ///
  /// Its own channel for both directions: muting booking pings must not also
  /// mute "your payment is due", and a reminder that can wait a day must never
  /// ring like the WhatsApp-down alarm. Default importance, no sound override.
  static const account = 'scalivo.account';
  static const accountName = 'Account and billing';

  /// Local reminders scheduled on this phone: an appointment coming up, the
  /// morning list, visits left unmarked. High importance (a heads-up banner):
  /// "your 4pm is in 15 minutes" is only useful if it is seen in time. Its own
  /// channel so muting booking pushes does not silence the reminders.
  static const reminders = 'scalivo.reminders';
  static const remindersName = 'Appointment reminders';
}

/// Notification ids below this are pushes drawn in the foreground; local
/// reminders use ids from here up, so the two never replace each other.
const kLocalNotificationIdBase = 1 << 30;

/// A stable id for [key] below [kLocalNotificationIdBase] (FNV-1a), so the same
/// event — "booking X cancelled" — replaces its earlier notification instead of
/// stacking a second one.
int pushNotificationId(String key) {
  var hash = 0x811c9dc5;
  for (final unit in key.codeUnits) {
    hash = ((hash ^ unit) * 0x01000193) & 0xffffffff;
  }
  return hash % kLocalNotificationIdBase;
}

/// Where a notification may send the owner, parsed and validated.
///
/// Both pushes and local reminders route through this, so a payload can only
/// ever name an allow-listed screen and well-formed ids.
class PushTarget {
  const PushTarget(this.path, {this.businessId, this.bookingId, this.clientId, this.briefingId, this.at});

  final String path;
  final String? businessId;
  final String? bookingId;
  final String? clientId;

  /// For `/briefings`: the briefing the notification was about.
  final String? briefingId;

  /// The appointment's start, for `/appointment`: which calendar day to open.
  final DateTime? at;

  static final _businessId = RegExp(r'^[a-zA-Z0-9_-]{1,80}$');
  static final _objectId = RegExp(r'^[a-f0-9]{24}$');

  /// Parses a route string such as `/appointment?bookingId=…&at=…`. Null when
  /// the path is not allow-listed, any value is malformed, a query key is
  /// unknown, or a route's required id is missing.
  static PushTarget? parse(String route) {
    if (route.length > 400) return null;
    final uri = Uri.tryParse(route);
    if (uri == null || uri.hasScheme || uri.hasAuthority || uri.hasFragment || !kPushRoutes.contains(uri.path)) {
      return null;
    }
    const allowed = {'businessId', 'bookingId', 'clientId', 'briefingId', 'at'};
    final params = uri.queryParametersAll;
    if (params.keys.any((k) => !allowed.contains(k)) || params.values.any((v) => v.length != 1)) return null;
    final q = uri.queryParameters;
    final businessId = q['businessId'];
    final bookingId = q['bookingId'];
    final clientId = q['clientId'];
    final briefingId = q['briefingId'];
    final at = q['at'] == null ? null : DateTime.tryParse(q['at']!);
    if (businessId != null && !_businessId.hasMatch(businessId)) return null;
    if (bookingId != null && !_objectId.hasMatch(bookingId)) return null;
    if (clientId != null && !_objectId.hasMatch(clientId)) return null;
    if (briefingId != null && !_objectId.hasMatch(briefingId)) return null;
    if (q['at'] != null && at == null) return null;
    if (uri.path == '/appointment' && (bookingId == null || at == null)) return null;
    if (uri.path == '/client' && clientId == null) return null;
    return PushTarget(uri.path, businessId: businessId, bookingId: bookingId, clientId: clientId, briefingId: briefingId, at: at);
  }

  /// The route string, as a notification payload carries it.
  String toRoute() {
    final query = <String, String>{
      'businessId': ?businessId,
      'bookingId': ?bookingId,
      'clientId': ?clientId,
      'briefingId': ?briefingId,
      'at': ?at?.toUtc().toIso8601String(),
    };
    return query.isEmpty ? path : Uri(path: path, queryParameters: query).toString();
  }
}

/// The only paths a notification may open. Anything else is ignored, so a
/// push payload can never send the owner somewhere arbitrary.
const kPushRoutes = [
  '/qr',
  '/briefings',
  '/appointments',
  '/appointment',
  '/follow-ups',
  '/plan',
  '/client',
  '/reviews',
  '/grow',
  '/setup',
  '/profile',
  '/photos',
];

/// Data-payload key the backend sets so the app knows where to send someone.
///
/// A Session Health push must open the QR screen directly. Landing on Home and
/// making a worried owner hunt for the fix wastes the minutes the alert bought.
const kPushRoute = 'route';

/// Called for messages that arrive while the app is terminated or backgrounded.
///
/// Must be a top-level function: Android spawns a SEPARATE Dart isolate for it,
/// which shares no state with the running app. That is also why it re-runs
/// `Firebase.initializeApp` — the isolate has none of the app's setup.
///
/// Deliberately does almost nothing. The system tray notification is drawn by
/// FCM itself from the `notification` block; work done here is invisible to the
/// owner and runs under a short execution budget.
@pragma('vm:entry-point')
Future<void> _onBackgroundMessage(RemoteMessage message) async {
  await Firebase.initializeApp(options: DefaultFirebaseOptions.currentPlatform);
}

/// Firebase Cloud Messaging.
///
/// Everything FCM-specific lives behind this class, so the rest of the app deals
/// in "a token" and "a route was tapped" and never imports firebase_messaging.
class PushService {
  static final _local = FlutterLocalNotificationsPlugin();
  static Future<void>? _initialising;
  static const _timeout = Duration(seconds: 10);

  /// Held statically so a tap on a FOREGROUND notification routes the same way
  /// as a tap on a system one. Those take different paths — FCM delivers the
  /// background tap, flutter_local_notifications delivers this one — and an
  /// alarm that opens the QR screen only when the app was closed is a trap.
  static void Function(String route)? _tapHandler;
  static Future<void>? _channelsReady;
  static final _foregroundData = StreamController<Map<String, String>>.broadcast();

  /// The data of every push that arrives while the app is open. The reminder
  /// scheduler listens for booking changes here to reschedule.
  static Stream<Map<String, String>> get foregroundData => _foregroundData.stream;

  /// iOS draws foreground pushes itself (see [_initialise]); Android does not,
  /// so the app draws them. Web has neither local notifications nor channels.
  static bool get _drawsForegroundPushes => !kIsWeb && defaultTargetPlatform == TargetPlatform.android;
  static bool get _isIOS => !kIsWeb && defaultTargetPlatform == TargetPlatform.iOS;

  void Function(String route)? _handler;
  StreamSubscription<RemoteMessage>? _opened, _foreground;
  bool _disposed = false;

  void dispose() {
    _disposed = true;
    if (identical(_tapHandler, _handler)) _tapHandler = null;
    unawaited(_opened?.cancel());
    unawaited(_foreground?.cancel());
  }

  /// Idempotent: [ensureChannels] and [token] are both called on paths that can
  /// run more than once (app start, every login, token rotation).
  Future<void> _init() => _initialising ??= _initialise();

  Future<void> _initialise() async {
    try {
      await Firebase.initializeApp(options: DefaultFirebaseOptions.currentPlatform);
      FirebaseMessaging.onBackgroundMessage(_onBackgroundMessage);
      // iOS: let the system show a push that arrives while the app is open, as
      // it would in the background. The app then does not draw its own copy
      // ([_drawsForegroundPushes]), so there is exactly one. Sound plays only
      // when the push asks for it (the WhatsApp-down alarm).
      if (_isIOS) {
        await FirebaseMessaging.instance.setForegroundNotificationPresentationOptions(
          alert: true,
          badge: true,
          sound: true,
        );
      }
    } catch (_) {
      _initialising = null;
      rethrow;
    }
  }

  Future<StreamSubscription<String>?> watchToken(
    void Function(String) handler,
  ) async {
    try {
      await _init().timeout(_timeout);
      return FirebaseMessaging.instance.onTokenRefresh.listen(handler);
    } catch (_) {
      return null;
    }
  }

  /// Stop this device receiving notifications for the signed-out account.
  Future<void> deleteToken() async {
    try {
      await _init().timeout(_timeout);
      await FirebaseMessaging.instance.deleteToken().timeout(_timeout);
    } catch (_) {
      debugPrint('[push] could not revoke device token');
    }
  }

  /// The FCM registration token for this device, or null if push is unavailable.
  ///
  /// Null is a normal outcome, not a failure: the owner may have denied the
  /// permission, or the device may have no Play Services. The caller registers
  /// what it gets and the backend simply has one fewer device to reach.
  Future<String?> token() async {
    try {
      await _init().timeout(_timeout);

      // Android 13+ and iOS both require an explicit grant. Asking here — on
      // login, once the owner has committed to the app — beats asking on first
      // launch, when a stranger's permission dialog is easy to dismiss.
      final settings = await FirebaseMessaging.instance.requestPermission();
      // Local reminders use the same permission on Android; iOS asks for them
      // separately. Both are asked here, at sign-in, never on first launch.
      if (_isIOS) {
        await _local
            .resolvePlatformSpecificImplementation<IOSFlutterLocalNotificationsPlugin>()
            ?.requestPermissions(alert: true, badge: true, sound: true);
      }
      if (settings.authorizationStatus == AuthorizationStatus.denied) {
        debugPrint('[push] notifications denied — the owner will not get outage alerts');
        return null;
      }

      return await FirebaseMessaging.instance.getToken().timeout(_timeout);
    } catch (err) {
      // Never let push break login. An owner who cannot sign in because
      // notifications failed is a far worse outcome than a missed alert.
      debugPrint('[push] could not get a token');
      return null;
    }
  }

  /// The route a push's data asks for, with its ids, or null.
  ///
  /// The backend sends `route`, `businessId`, and when it has them `bookingId`,
  /// `clientId` and `startsAt`. An appointment push whose booking is missing or
  /// malformed still opens the appointment list rather than nothing.
  static String? notificationRoute(Map<String, dynamic> data) {
    final route = data[kPushRoute];
    if (route is! String || !kPushRoutes.contains(route)) return null;
    String? text(String key) => data[key] is String ? data[key] as String : null;
    final businessId = data['businessId'];
    if (businessId != null && businessId is! String) return null;
    final query = <String, String>{
      if (businessId != null) 'businessId': businessId as String,
      if (route == '/appointment' && text('bookingId') != null) 'bookingId': text('bookingId')!,
      if (route == '/appointment' && text('startsAt') != null) 'at': text('startsAt')!,
      if (route == '/client' && text('clientId') != null) 'clientId': text('clientId')!,
      if (route == '/briefings' && text('briefingId') != null) 'briefingId': text('briefingId')!,
    };
    final candidate = query.isEmpty ? route : Uri(path: route, queryParameters: query).toString();
    final target = PushTarget.parse(candidate);
    if (target != null) return target.toRoute();
    if (route == '/appointment') {
      return PushTarget.parse(Uri(path: '/appointments', queryParameters: {if (businessId != null) 'businessId': businessId as String}).toString())?.toRoute();
    }
    return null;
  }

  /// Opens [route] exactly as if its notification had been tapped. The inbox
  /// uses this so a stored notification lands where its push would have.
  static void openRoute(String route) => _tapHandler?.call(route);

  /// The route of the local notification that launched the app, if one did.
  static String? launchRoute(NotificationAppLaunchDetails? details) {
    if (details == null || !details.didNotificationLaunchApp) return null;
    final payload = details.notificationResponse?.payload;
    if (payload == null || payload.isEmpty) return null;
    return PushTarget.parse(payload)?.toRoute();
  }

  /// Called when a notification is tapped, and when one launched the app.
  void onNotificationTap(void Function(String route) handler) {
    _handler = handler;
    _tapHandler = handler;

    unawaited(() async {
      try {
        await _init().timeout(_timeout);
        if (_disposed) return;

        // A tap while the app was merely backgrounded.
        _opened = FirebaseMessaging.onMessageOpenedApp.listen((message) {
          final route = notificationRoute(message.data);
          if (route != null) handler(route);
        });

        // The app was TERMINATED and the notification started it. This arrives
        // once, is easy to forget, and is exactly the case a session-down alert
        // hits — the owner's phone was in their pocket.
        final initial = await FirebaseMessaging.instance.getInitialMessage().timeout(_timeout);
        if (_disposed) return;
        final route = initial == null ? null : notificationRoute(initial.data);
        if (route != null) handler(route);

        // The same, for a LOCAL notification (a reminder, or a push the app
        // drew while open) tapped after the app was killed.
        if (!kIsWeb) {
          await _channelsReady;
          final launch = await _local.getNotificationAppLaunchDetails().timeout(_timeout);
          if (_disposed) return;
          final localRoute = launchRoute(launch);
          if (localRoute != null) handler(localRoute);
        }

        // Foregrounded messages draw no system notification on Android, so
        // there is nothing to tap unless we draw it ourselves.
        _foreground = FirebaseMessaging.onMessage.listen(_onForegroundMessage);
      } catch (err) {
        debugPrint('[push] could not attach notification handlers');
      }
    }());
  }

  /// Creates the channels above. Android needs them to exist before the
  /// first notification arrives, or it silently uses a default channel — and a
  /// default channel is one the owner can mute along with everything else.
  Future<void> ensureChannels() => _channelsReady ??= _ensureChannels();

  Future<void> _ensureChannels() async {
    if (kIsWeb) return;
    try {
      await _init().timeout(_timeout);

      await _local.initialize(
        const InitializationSettings(
          android: AndroidInitializationSettings('@drawable/ic_stat_scalivo'),
          // No permission prompt on first launch, to a stranger on the welcome
          // screen: [token] asks at sign-in, when the owner has a reason to say yes.
          iOS: DarwinInitializationSettings(
            requestAlertPermission: false,
            requestBadgePermission: false,
            requestSoundPermission: false,
          ),
        ),
        onDidReceiveNotificationResponse: (response) {
          final route = response.payload;
          if (route != null && route.isNotEmpty) _tapHandler?.call(route);
        },
      );

      final android = _local
          .resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();
      if (android == null) return; // iOS has no channels

      await android.createNotificationChannel(
        const AndroidNotificationChannel(
          PushChannels.bookings,
          PushChannels.bookingsName,
          description: 'New bookings and customer messages.',
          importance: Importance.defaultImportance,
        ),
      );

      await android.createNotificationChannel(
        const AndroidNotificationChannel(
          PushChannels.sessionHealth,
          PushChannels.sessionHealthName,
          description: 'Alerts when your WhatsApp disconnects and customers cannot book.',
          importance: Importance.max,
          enableVibration: true,
        ),
      );

      await android.createNotificationChannel(
        const AndroidNotificationChannel(
          PushChannels.briefings,
          PushChannels.briefingsName,
          description: 'Your morning summary, the Monday look back, and things worth your attention.',
          // Default rather than low: it should appear in the tray and be worth
          // reading, but it must never make a sound at seven in the morning.
          importance: Importance.defaultImportance,
        ),
      );

      await android.createNotificationChannel(
        const AndroidNotificationChannel(
          PushChannels.account,
          PushChannels.accountName,
          description: 'Reminders when your Scalivo subscription is due or overdue.',
          importance: Importance.defaultImportance,
        ),
      );

      await android.createNotificationChannel(
        const AndroidNotificationChannel(
          PushChannels.reminders,
          PushChannels.remindersName,
          description: 'Reminders on this phone before each appointment, and your day at a glance.',
          importance: Importance.high,
        ),
      );
    } catch (err) {
      debugPrint('[push] could not create channels');
    }
  }

  /// Draw a notification for a message that arrived while the app was open.
  void _onForegroundMessage(RemoteMessage message) {
    _foregroundData.add({
      for (final entry in message.data.entries) entry.key: '${entry.value}',
    });
    if (_drawsForegroundPushes) unawaited(_showForeground(message));
  }

  Future<void> _showForeground(RemoteMessage message) async {
    final notification = message.notification;
    if (notification == null) return;

    // The backend sets this; falling back to bookings is the safe direction —
    // it under-escalates rather than crying wolf on the alarm channel.
    final channel = message.data['channel'] as String? ?? PushChannels.bookings;
    final isAlarm = channel == PushChannels.sessionHealth;

    // The name has to match the channel that was created under this id, or a
    // notification arriving before ensureChannels ran would register a channel
    // the owner sees under the wrong label in their system settings — and Android
    // never renames a channel once it exists.
    final name = switch (channel) {
      PushChannels.sessionHealth => PushChannels.sessionHealthName,
      PushChannels.briefings => PushChannels.briefingsName,
      PushChannels.account => PushChannels.accountName,
      PushChannels.reminders => PushChannels.remindersName,
      _ => PushChannels.bookingsName,
    };

    // The same event replaces its earlier notification: a stable id and tag
    // from what happened and to which booking/customer, not a random one.
    final key = foregroundKey(message.data, fallback: message.messageId ?? '${notification.title}|${notification.body}');

    await _local.show(
      pushNotificationId(key),
      notification.title,
      notification.body,
      NotificationDetails(
        android: AndroidNotificationDetails(
          channel,
          name,
          importance: isAlarm ? Importance.max : Importance.defaultImportance,
          priority: isAlarm ? Priority.high : Priority.defaultPriority,
          tag: key,
          // Long bodies ("Zara moved Facial from 4:00 to 6:00 pm") expand
          // instead of being cut off at one line.
          styleInformation: BigTextStyleInformation(notification.body ?? ''),
        ),
        iOS: const DarwinNotificationDetails(),
      ),
      payload: notificationRoute(message.data),
    );
  }

  /// What makes two pushes "the same notification": the event and its subject.
  @visibleForTesting
  static String foregroundKey(Map<String, dynamic> data, {required String fallback}) {
    final kind = data['kind'];
    final subject = data['bookingId'] ?? data['clientId'];
    if (kind is String && kind.isNotEmpty) {
      return subject is String ? '$kind:$subject' : '$kind:${data['businessId'] ?? ''}';
    }
    return fallback;
  }
}
