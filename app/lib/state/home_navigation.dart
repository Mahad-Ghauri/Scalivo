import 'package:flutter/foundation.dart';

/// The home tabs, by position in the bottom bar.
abstract final class HomeTab {
  static const today = 0;
  static const calendar = 1;
  static const clients = 2;
  static const grow = 3;
  static const settings = 4;
}

/// An appointment a notification asked to open.
@immutable
class AppointmentRequest {
  const AppointmentRequest({required this.bookingId, required this.at});

  final String bookingId;

  /// When it starts: which calendar day to load before looking for it.
  final DateTime at;
}

/// Requests from outside the home screen — a tapped notification — to switch
/// tab or open an appointment.
///
/// Lives above the auth gate so a tap that arrives before the home screen is
/// built (a cold start) is kept until it is. The home shell consumes each
/// request once.
class HomeNavigation extends ChangeNotifier {
  int? _tab;
  AppointmentRequest? _appointment;

  void selectTab(int tab) {
    _tab = tab;
    notifyListeners();
  }

  /// Opens the Calendar on that appointment's day with its booking sheet open.
  void openAppointment(AppointmentRequest request) {
    _tab = HomeTab.calendar;
    _appointment = request;
    notifyListeners();
  }

  /// The tab asked for, once.
  int? takeTab() {
    final tab = _tab;
    _tab = null;
    return tab;
  }

  /// The appointment asked for, once.
  AppointmentRequest? takeAppointment() {
    final request = _appointment;
    _appointment = null;
    return request;
  }

  /// Sign-out or a business switch: nothing pending survives it.
  void clear() {
    _tab = null;
    _appointment = null;
  }
}
