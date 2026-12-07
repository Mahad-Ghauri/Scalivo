import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// What this phone reminds its owner about, on this phone only.
///
/// Not the business's customer reminders (those are WhatsApp messages and live
/// on the server, in the Settings "Reminders" card). These are local
/// notifications, so they are stored on the device and differ per phone.
@immutable
class ReminderPrefs {
  const ReminderPrefs({
    this.appointments = true,
    this.leadMinutes = 15,
    this.morningList = true,
    this.morningMinutes = 8 * 60,
    this.endOfDay = true,
  });

  static const leadChoices = [5, 10, 15, 30, 60];

  /// When the end-of-day nudge fires, business time.
  static const endOfDayMinutes = 21 * 60;

  /// A notification before each appointment.
  final bool appointments;
  final int leadMinutes;

  /// "Today: 6 appointments, first at 10:00 AM".
  final bool morningList;

  /// Minutes after midnight, business time.
  final int morningMinutes;

  /// "3 visits today aren't marked done", at 9 PM.
  final bool endOfDay;

  bool get anyOn => appointments || morningList || endOfDay;

  ReminderPrefs copyWith({
    bool? appointments,
    int? leadMinutes,
    bool? morningList,
    int? morningMinutes,
    bool? endOfDay,
  }) => ReminderPrefs(
    appointments: appointments ?? this.appointments,
    leadMinutes: leadMinutes ?? this.leadMinutes,
    morningList: morningList ?? this.morningList,
    morningMinutes: morningMinutes ?? this.morningMinutes,
    endOfDay: endOfDay ?? this.endOfDay,
  );

  @override
  bool operator ==(Object other) =>
      other is ReminderPrefs &&
      other.appointments == appointments &&
      other.leadMinutes == leadMinutes &&
      other.morningList == morningList &&
      other.morningMinutes == morningMinutes &&
      other.endOfDay == endOfDay;

  @override
  int get hashCode => Object.hash(appointments, leadMinutes, morningList, morningMinutes, endOfDay);
}

/// Loads and saves [ReminderPrefs]. Notifies on every change so the scheduler
/// can reschedule.
///
/// A storage failure falls back to the defaults rather than throwing: losing a
/// preference is a smaller problem than a settings screen that will not open.
class ReminderSettings extends ChangeNotifier {
  ReminderSettings({Future<SharedPreferences> Function()? prefs})
    : _prefs = prefs ?? SharedPreferences.getInstance;

  static const _prefix = 'scalivo.reminders.';

  final Future<SharedPreferences> Function() _prefs;
  ReminderPrefs _value = const ReminderPrefs();
  bool _loaded = false;
  Future<void>? _loading;

  ReminderPrefs get value => _value;
  bool get loaded => _loaded;

  Future<void> load() => _loading ??= _load();

  Future<void> _load() async {
    try {
      final p = await _prefs();
      const d = ReminderPrefs();
      final lead = p.getInt('${_prefix}leadMinutes') ?? d.leadMinutes;
      final morning = p.getInt('${_prefix}morningMinutes') ?? d.morningMinutes;
      _value = ReminderPrefs(
        appointments: p.getBool('${_prefix}appointments') ?? d.appointments,
        leadMinutes: ReminderPrefs.leadChoices.contains(lead) ? lead : d.leadMinutes,
        morningList: p.getBool('${_prefix}morningList') ?? d.morningList,
        morningMinutes: morning >= 0 && morning < 24 * 60 ? morning : d.morningMinutes,
        endOfDay: p.getBool('${_prefix}endOfDay') ?? d.endOfDay,
      );
    } catch (_) {
      debugPrint('[reminders] could not read settings; using defaults');
    }
    _loaded = true;
    notifyListeners();
  }

  Future<void> update(ReminderPrefs next) async {
    if (next == _value) return;
    _value = next;
    notifyListeners();
    try {
      final p = await _prefs();
      await Future.wait([
        p.setBool('${_prefix}appointments', next.appointments),
        p.setInt('${_prefix}leadMinutes', next.leadMinutes),
        p.setBool('${_prefix}morningList', next.morningList),
        p.setInt('${_prefix}morningMinutes', next.morningMinutes),
        p.setBool('${_prefix}endOfDay', next.endOfDay),
      ]);
    } catch (_) {
      debugPrint('[reminders] could not save settings');
    }
  }
}
