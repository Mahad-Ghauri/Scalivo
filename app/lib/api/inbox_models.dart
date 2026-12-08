import 'growth_models.dart';

/// One notification in the owner's inbox: a push Scalivo sent, kept for 90 days.
class InboxNotification {
  InboxNotification({
    required this.id,
    required this.title,
    required this.body,
    required this.channel,
    required this.createdAt,
    this.kind,
    this.route,
    this.bookingId,
    this.clientId,
    this.startsAt,
    this.read = false,
  });

  factory InboxNotification.fromJson(Map<String, dynamic> json) {
    String? optional(String key, int max) => json[key] == null ? null : wireText(json[key], max: max);
    final notification = InboxNotification(
      id: wireText(json['id'], max: 24),
      kind: optional('kind', 60),
      title: wireText(json['title'], max: 300),
      body: wireText(json['body'], max: 2000),
      channel: wireText(json['channel'], max: 60),
      route: optional('route', 60),
      bookingId: optional('bookingId', 24),
      clientId: optional('clientId', 24),
      startsAt: json['startsAt'] == null ? null : wireDate(json['startsAt']),
      createdAt: wireDate(json['createdAt']),
      read: wireBool(json['read']),
    );
    if (!RegExp(r'^[a-fA-F0-9]{24}$').hasMatch(notification.id)) {
      throw const FormatException('Invalid notification');
    }
    return notification;
  }

  final String id, title, body, channel;
  final String? kind, route, bookingId, clientId;
  final DateTime? startsAt;
  final DateTime createdAt;
  bool read;

  /// The same data a push carries, so a tap routes exactly as the push would
  /// (PushService.notificationRoute).
  Map<String, dynamic> pushData(String businessId) => {
    'route': ?route,
    'businessId': businessId,
    'bookingId': ?bookingId,
    'clientId': ?clientId,
    'startsAt': ?startsAt?.toUtc().toIso8601String(),
  };
}

class InboxPage {
  InboxPage.fromJson(Map<String, dynamic> json)
    : notifications = wireList(json['notifications'], InboxNotification.fromJson, 100),
      nextBefore = json['nextBefore'] == null ? null : wireText(json['nextBefore'], max: 24),
      unread = wireCount(json['unread']);

  final List<InboxNotification> notifications;
  final String? nextBefore;
  final int unread;
}
