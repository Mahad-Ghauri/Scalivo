/// Google Calendar two-way sync (backend/src/google/routes.ts).
library;

DateTime? _date(Object? value) =>
    value is String ? DateTime.tryParse(value)?.toUtc() : null;

class GoogleCalendarMapping {
  const GoogleCalendarMapping({
    required this.calendarId,
    required this.summary,
    required this.staffId,
    required this.writable,
    this.lastSyncedAt,
  });

  final String calendarId;
  final String summary;

  /// null: the whole-business calendar.
  final String? staffId;
  final bool writable;
  final DateTime? lastSyncedAt;

  factory GoogleCalendarMapping.fromJson(Map<String, dynamic> json) =>
      GoogleCalendarMapping(
        calendarId: json['calendarId'] as String,
        summary: json['summary'] as String? ?? '',
        staffId: json['staffId'] as String?,
        writable: json['writable'] as bool? ?? true,
        lastSyncedAt: _date(json['lastSyncedAt']),
      );
}

class GoogleCalendarConnectionInfo {
  const GoogleCalendarConnectionInfo({
    required this.accountEmail,
    required this.needsReconnect,
    required this.includePhone,
    required this.lastSyncAt,
    required this.lastSyncOk,
    required this.lastError,
    required this.calendars,
  });

  final String? accountEmail;
  final bool needsReconnect;
  final bool includePhone;
  final DateTime? lastSyncAt;
  final bool? lastSyncOk;
  final String? lastError;
  final List<GoogleCalendarMapping> calendars;

  factory GoogleCalendarConnectionInfo.fromJson(Map<String, dynamic> json) =>
      GoogleCalendarConnectionInfo(
        accountEmail: json['accountEmail'] as String?,
        needsReconnect: json['status'] == 'reconnect',
        includePhone: json['includePhone'] as bool? ?? false,
        lastSyncAt: _date(json['lastSyncAt']),
        lastSyncOk: json['lastSyncOk'] as bool?,
        lastError: json['lastError'] as String?,
        calendars: [
          for (final c in json['calendars'] as List<dynamic>? ?? const [])
            GoogleCalendarMapping.fromJson(c as Map<String, dynamic>),
        ],
      );
}

class GoogleCalendarOption {
  const GoogleCalendarOption({
    required this.id,
    required this.summary,
    required this.primary,
    required this.writable,
  });

  final String id;
  final String summary;
  final bool primary;
  final bool writable;

  factory GoogleCalendarOption.fromJson(Map<String, dynamic> json) =>
      GoogleCalendarOption(
        id: json['id'] as String,
        summary: json['summary'] as String? ?? '',
        primary: json['primary'] as bool? ?? false,
        writable: json['writable'] as bool? ?? false,
      );
}

class GoogleCalendarStatus {
  const GoogleCalendarStatus({
    required this.configured,
    required this.connection,
    required this.available,
    required this.availableError,
    required this.staff,
  });

  /// False: the server has no Google client set up, so there is nothing to connect.
  final bool configured;
  final GoogleCalendarConnectionInfo? connection;

  /// The connected account's calendars; null when they could not be listed.
  final List<GoogleCalendarOption>? available;
  final String? availableError;
  final List<({String id, String name})> staff;

  factory GoogleCalendarStatus.fromJson(Map<String, dynamic> json) {
    final connection = json['connection'];
    final available = json['available'];
    return GoogleCalendarStatus(
      configured: json['configured'] as bool? ?? false,
      connection: connection is Map<String, dynamic>
          ? GoogleCalendarConnectionInfo.fromJson(connection)
          : null,
      available: available is List
          ? [
              for (final c in available)
                GoogleCalendarOption.fromJson(c as Map<String, dynamic>),
            ]
          : null,
      availableError: json['availableError'] as String?,
      staff: [
        for (final s in json['staff'] as List<dynamic>? ?? const [])
          (
            id: (s as Map<String, dynamic>)['id'] as String,
            name: s['name'] as String? ?? 'Staff',
          ),
      ],
    );
  }
}
