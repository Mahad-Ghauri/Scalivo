import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api/api_client.dart';
import '../api/google_calendar_models.dart';
import '../state/auth_controller.dart';
import '../theme.dart';
import '../widgets/owner_report_widgets.dart';
import '../widgets/sc_button.dart';

/// Two-way Google Calendar sync (backend/src/google).
///
/// Connecting happens in the browser — Google's consent screen — and lands on
/// a Scalivo web page that says to come back here. The screen reloads when the
/// app returns to the foreground, so the owner comes back to the mapping step.
class GoogleCalendarScreen extends StatefulWidget {
  const GoogleCalendarScreen({super.key, this.launcher});

  /// Opens Google's consent page. Injected in tests; defaults to the browser.
  final Future<bool> Function(Uri uri)? launcher;

  @override
  State<GoogleCalendarScreen> createState() => _GoogleCalendarScreenState();
}

/// Dropdown value for "busy here blocks everyone".
const _wholeBusiness = '__business__';

class _GoogleCalendarScreenState extends State<GoogleCalendarScreen>
    with WidgetsBindingObserver {
  GoogleCalendarStatus? _status;
  ApiException? _error;
  bool _loading = true;
  bool _busy = false;
  int _version = 0;

  /// calendarId → staff id, [_wholeBusiness], or absent for "not used".
  Map<String, String> _assignments = {};
  bool _includePhone = false;

  late final AuthController _auth = context.read<AuthController>();
  String get _businessId => _auth.business!.id;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _load();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // Back from Google's consent page in the browser.
    if (state == AppLifecycleState.resumed && !_busy) _load();
  }

  Future<void> _load() async {
    final version = ++_version;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final status = await _auth.api.googleCalendar(_businessId);
      if (!mounted || version != _version) return;
      setState(() {
        _status = status;
        _assignments = {
          for (final c in status.connection?.calendars ?? const <GoogleCalendarMapping>[])
            c.calendarId: c.staffId ?? _wholeBusiness,
        };
        _includePhone = status.connection?.includePhone ?? false;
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

  void _toast(String message) => ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(message)));

  /// Runs one action with the buttons disabled, and reports its failure.
  Future<void> _run(Future<void> Function() action, {String? done}) async {
    setState(() => _busy = true);
    try {
      await action();
      if (done != null && mounted) _toast(done);
    } on ApiException catch (err) {
      if (mounted) _toast(err.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _connect() => _run(() async {
    final url = await _auth.api.googleCalendarConnectUrl(_businessId);
    final open =
        widget.launcher ?? (u) => launchUrl(u, mode: LaunchMode.externalApplication);
    if (!await open(url) && mounted) {
      _toast('Couldn’t open the browser. Connect from the web dashboard instead.');
    }
  });

  Future<void> _save() => _run(() async {
    await _auth.api.saveGoogleCalendarMapping(
      _businessId,
      calendars: [
        for (final MapEntry(:key, :value) in _assignments.entries)
          (calendarId: key, staffId: value == _wholeBusiness ? null : value),
      ],
      includePhone: _includePhone,
    );
    await _load();
  }, done: 'Saved. Syncing starts within a minute.');

  Future<void> _sync() => _run(() async {
    await _auth.api.syncGoogleCalendar(_businessId);
    await _load();
  }, done: 'Synced');

  Future<void> _disconnect() async {
    final sure = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Disconnect Google Calendar?'),
        content: const Text(
          'Upcoming Scalivo appointments are removed from Google, and Google busy '
          'times stop blocking bookings.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('Cancel'),
          ),
          TextButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('Disconnect'),
          ),
        ],
      ),
    );
    if (sure != true) return;
    await _run(() async {
      await _auth.api.disconnectGoogleCalendar(_businessId);
      await _load();
    }, done: 'Google Calendar disconnected');
  }

  @override
  Widget build(BuildContext context) {
    final status = _status;
    return OwnerReportPage(
      title: 'Google Calendar',
      loading: _loading && status == null,
      error: _error,
      onRefresh: _load,
      children: [
        const Text(
          'Busy times in Google Calendar stop customers booking that person, and '
          'Scalivo appointments appear in Google. Appointments already booked are '
          'never cancelled — you’re told about clashes instead.',
          style: TextStyle(fontSize: 15, color: Sc.inkMuted, height: 1.4),
        ),
        const SizedBox(height: 20),
        if (status != null) ..._body(status),
      ],
    );
  }

  List<Widget> _body(GoogleCalendarStatus status) {
    if (!status.configured) {
      return const [
        Text(
          'Google Calendar sync isn’t available on this server yet.',
          style: TextStyle(fontSize: 15, color: Sc.slate),
        ),
      ];
    }
    final connection = status.connection;
    if (connection == null) {
      return [
        ScButton(
          label: 'Connect Google Calendar',
          loading: _busy,
          loadingLabel: 'Opening Google…',
          onPressed: _busy ? null : _connect,
        ),
        const SizedBox(height: 10),
        const Text(
          'Google opens in your browser. When it says “connected”, come back here '
          'to choose whose calendar is whose.',
          style: TextStyle(fontSize: 13, color: Sc.slate),
        ),
      ];
    }

    return [
      ReportSection(
        title: 'Account',
        children: [
          ReportMetric(label: 'Google account', value: connection.accountEmail ?? 'Connected'),
          ReportMetric(
            label: 'Status',
            value: connection.needsReconnect
                ? 'Needs reconnecting'
                : connection.lastSyncOk == false
                ? 'Sync problem'
                : 'Connected',
          ),
          ReportMetric(
            label: 'Last synced',
            value: connection.lastSyncAt == null
                ? 'Not yet'
                : MaterialLocalizations.of(context).formatTimeOfDay(
                    TimeOfDay.fromDateTime(connection.lastSyncAt!.toLocal()),
                  ),
          ),
          if (connection.lastError != null)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                connection.lastError!,
                style: const TextStyle(fontSize: 14, color: Sc.danger),
              ),
            ),
        ],
      ),
      if (connection.needsReconnect)
        ScButton(
          label: 'Reconnect Google Calendar',
          loading: _busy,
          onPressed: _busy ? null : _connect,
        )
      else if (status.available != null)
        ..._mapping(status)
      else if (status.availableError != null)
        Text(status.availableError!, style: const TextStyle(fontSize: 14, color: Sc.danger)),
      const SizedBox(height: 16),
      if (!connection.needsReconnect) ...[
        OutlinedButton(
          onPressed: _busy ? null : _sync,
          child: const Text('Sync now'),
        ),
        const SizedBox(height: 10),
      ],
      ScButton(
        label: 'Disconnect',
        tone: ScButtonTone.danger,
        onPressed: _busy ? null : _disconnect,
      ),
    ];
  }

  List<Widget> _mapping(GoogleCalendarStatus status) {
    final staff = status.staff;
    return [
      ReportSection(
        title: 'Whose calendar is whose',
        children: [
          const Text(
            'Appointments go to each person’s calendar, or to the whole-business '
            'calendar if they have none.',
            style: TextStyle(fontSize: 13, color: Sc.slate),
          ),
          const SizedBox(height: 8),
          for (final calendar in status.available!)
            _calendarRow(calendar, staff),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Include customer phone numbers'),
            subtitle: const Text('Shown in the Google event. Off by default.'),
            value: _includePhone,
            onChanged: _busy ? null : (on) => setState(() => _includePhone = on),
          ),
        ],
      ),
      ScButton(label: 'Save', loading: _busy, onPressed: _busy ? null : _save),
    ];
  }

  Widget _calendarRow(
    GoogleCalendarOption calendar,
    List<({String id, String name})> staff,
  ) {
    // One calendar per person: a choice made on another row is not offered again.
    final taken = {
      for (final MapEntry(:key, :value) in _assignments.entries)
        if (key != calendar.id) value,
    };
    final label = [
      calendar.summary,
      if (calendar.primary) '(main)',
      if (!calendar.writable) '(read only)',
    ].join(' ');
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        children: [
          Expanded(
            child: Text(label, style: const TextStyle(fontSize: 15, color: Sc.ink)),
          ),
          const SizedBox(width: 12),
          Flexible(
            child: DropdownButton<String?>(
              key: ValueKey('google-calendar-${calendar.id}'),
              isExpanded: true,
              value: _assignments[calendar.id],
              onChanged: _busy
                  ? null
                  : (value) => setState(() {
                      if (value == null) {
                        _assignments.remove(calendar.id);
                      } else {
                        _assignments[calendar.id] = value;
                      }
                    }),
              items: [
                const DropdownMenuItem<String?>(value: null, child: Text('Not used')),
                if (!taken.contains(_wholeBusiness) ||
                    _assignments[calendar.id] == _wholeBusiness)
                  const DropdownMenuItem<String?>(
                    value: _wholeBusiness,
                    child: Text('Whole business'),
                  ),
                for (final member in staff)
                  if (!taken.contains(member.id))
                    DropdownMenuItem<String?>(value: member.id, child: Text(member.name)),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
