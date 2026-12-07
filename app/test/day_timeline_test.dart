import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:scalivo_owner/api/models.dart';
import 'package:scalivo_owner/widgets/day_timeline.dart';

CalendarEntry _entry(String id, String client, int h, int m, int minutes, {String staff = 'Liza', String status = 'confirmed'}) {
  final start = DateTime(2026, 12, 7, h, m);
  return CalendarEntry(
    id: id, staffId: staff, staffName: staff, clientId: id, clientName: client, clientPhone: null,
    serviceId: 's', serviceName: 'Facial', startsAt: start, endsAt: start.add(Duration(minutes: minutes)),
    durationMinutes: minutes, status: status, priceMinor: 350000, source: 'whatsapp');
}

void main() {
  final day = DateTime(2026, 12, 7);

  Future<void> pump(WidgetTester tester, List<CalendarEntry> entries, {DateTime? now, ValueChanged<CalendarEntry>? onOpen}) async {
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: SingleChildScrollView(child: SizedBox(width: 360,
      child: DayTimeline(day: day, entries: entries, blocks: const [], now: now ?? DateTime(2026, 12, 8, 9),
        onOpen: onOpen ?? (_) {}))))));
  }

  testWidgets('sizes bookings by length and labels a free gap between them', (tester) async {
    await pump(tester, [_entry('a', 'Fatima Khan', 10, 0, 60), _entry('b', 'Hina Shah', 13, 0, 90)]);
    final a = tester.getSize(find.bySemanticsLabel(RegExp('Fatima Khan')));
    final b = tester.getSize(find.bySemanticsLabel(RegExp('Hina Shah')));
    expect(b.height / a.height, closeTo(1.5, 0.1));
    expect(find.text('Free from 11:00 AM · 2h'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('overlapping bookings share the width side by side', (tester) async {
    await pump(tester, [_entry('a', 'Sara Ali', 11, 0, 60), _entry('b', 'Mina J', 11, 30, 60, staff: 'Areeba')]);
    final a = tester.getRect(find.bySemanticsLabel(RegExp('Sara Ali')));
    final b = tester.getRect(find.bySemanticsLabel(RegExp('Mina J')));
    expect(a.overlaps(b), isFalse);
    expect(a.width, closeTo(b.width, 1));
  });

  testWidgets('shows the now line only on today, and opens a booking on tap', (tester) async {
    CalendarEntry? opened;
    await pump(tester, [_entry('a', 'Ayesha R', 10, 0, 60)], now: DateTime(2026, 12, 7, 12, 24), onOpen: (e) => opened = e);
    expect(find.text('12:24'), findsOneWidget);
    await tester.tap(find.bySemanticsLabel(RegExp('Ayesha R')));
    expect(opened?.id, 'a');
    await pump(tester, [_entry('a', 'Ayesha R', 10, 0, 60)]);
    expect(find.text('12:24'), findsNothing);
  });

  testWidgets('a 30-minute no-show fits on one line without overflow', (tester) async {
    await pump(tester, [_entry('a', 'Amna Qureshi', 16, 0, 30, status: 'no_show')]);
    expect(find.text('No-show'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('five bookings in one hour become one tile that lists them all', (tester) async {
    CalendarEntry? opened;
    await pump(tester, [
      for (var i = 0; i < 5; i++) _entry('e$i', 'Client $i', 11, i * 10, 60, staff: 'S$i'),
    ], onOpen: (e) => opened = e);
    expect(tester.takeException(), isNull);
    expect(find.bySemanticsLabel(RegExp('^5 bookings')), findsOneWidget);
    expect(find.bySemanticsLabel(RegExp('Client 0, Facial')), findsNothing); // grouped, not laned
    await tester.tap(find.bySemanticsLabel(RegExp('^5 bookings')));
    await tester.pumpAndSettle();
    for (var i = 0; i < 5; i++) {
      expect(find.bySemanticsLabel(RegExp('Client $i, Facial')), findsOneWidget);
    }
    await tester.tap(find.bySemanticsLabel(RegExp('Client 3, Facial')));
    await tester.pumpAndSettle();
    expect(opened?.id, 'e3');
    expect(tester.takeException(), isNull);
  });

  testWidgets('three at once stay side by side without overflow', (tester) async {
    await pump(tester, [for (var i = 0; i < 3; i++) _entry('e$i', 'Client $i', 11, 0, 30, staff: 'S$i', status: 'pending')]);
    expect(find.bySemanticsLabel(RegExp('^5 bookings|^3 bookings')), findsNothing);
    expect(tester.takeException(), isNull);
  });

  testWidgets('starts at the first booking, not at 9am', (tester) async {
    await pump(tester, [_entry('a', 'Late Client', 17, 0, 60)]);
    expect(find.text('9am'), findsNothing);
    expect(find.text('5pm'), findsOneWidget);
    expect(tester.getTopLeft(find.bySemanticsLabel(RegExp('Late Client'))).dy, lessThan(60));
  });

  testWidgets('today, the wait until the first booking is labelled free', (tester) async {
    await pump(tester, [_entry('a', 'Late Client', 17, 45, 60)], now: DateTime(2026, 12, 7, 12, 24));
    expect(find.text('12pm'), findsOneWidget);
    expect(find.text('9am'), findsNothing);
    expect(find.textContaining('Free from 12:24 PM'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
