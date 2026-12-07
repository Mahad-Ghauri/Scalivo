import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:scalivo_owner/api/models.dart';
import 'package:scalivo_owner/theme.dart';
import 'package:scalivo_owner/widgets/today_hero.dart';

/// The Today header's numbers and the next-client card.
final day = DateTime(2026, 12, 7);
DateTime at(int h, [int m = 0]) => day.add(Duration(hours: h, minutes: m));

CalendarEntry entry(String id, int h, int m, int minutes, {String status = 'confirmed', int price = 400000, String? phone = '+92 300 1234567', String? name = 'Fatima Khan'}) =>
  CalendarEntry(
    id: id, staffId: 's', staffName: 'Bilal', clientId: 'c', clientName: name, clientPhone: phone,
    serviceId: 'v', serviceName: 'Laser session', startsAt: at(h, m), endsAt: at(h, m).add(Duration(minutes: minutes)),
    durationMinutes: minutes, status: status, priceMinor: price, source: 'whatsapp');

void main() {
  group('DayStats', () {
    test('adds up takings, leaving out cancelled and no-shows', () {
      final stats = DayStats.of([
        entry('a', 10, 0, 45, status: 'completed', price: 650000),
        entry('b', 11, 30, 30, status: 'pending'),
        entry('c', 14, 0, 30, status: 'cancelled', price: 999900),
        entry('d', 15, 0, 60, status: 'no_show', price: 999900),
      ], at(11));
      expect(stats.expectedMinor, 650000 + 400000);
      expect(stats.live, 2);
      expect(stats.done, 1);
      expect(stats.toConfirm, 1);
    });

    test('says what is waiting and the longest free stretch still ahead', () {
      final stats = DayStats.of([
        entry('a', 10, 0, 45),
        entry('b', 11, 30, 30, status: 'pending'),
        entry('c', 14, 0, 30),
        entry('d', 15, 0, 60),
      ], at(9));
      expect(stats.sentence, '1 waiting for you to confirm. Free from 12:00 PM to 2:00 PM.');
    });

    test('ignores gaps that have already passed, and short ones', () {
      final stats = DayStats.of([entry('a', 9, 0, 30), entry('b', 12, 0, 30), entry('c', 12, 45, 30)], at(13));
      expect(stats.freeFrom, isNull);
      expect(stats.sentence, '3 still to come.');
    });

    test('has a calm line for an empty or finished day', () {
      expect(DayStats.of(const [], at(9)).sentence, 'Nothing booked yet today.');
      expect(DayStats.of([entry('a', 9, 0, 30, status: 'completed')], at(12)).sentence, 'All 1 done for today.');
    });
  });

  group('NextUpCard', () {
    test('picks the appointment in progress, then the next to start', () {
      final list = [entry('done', 9, 0, 30, status: 'completed'), entry('now', 10, 0, 60), entry('later', 12, 0, 30)];
      expect(NextUpCard.pick(list, at(10, 30))!.id, 'now');
      expect(NextUpCard.pick(list, at(11, 5))!.id, 'later');
      expect(NextUpCard.pick(list, at(13)), isNull);
    });

    Future<void> mount(WidgetTester tester, Widget child) => tester.pumpWidget(
      MaterialApp(theme: buildScalivoTheme(), home: Scaffold(body: SingleChildScrollView(child: child))));

    testWidgets('calls and messages the client, and opens the booking', (tester) async {
      final opened = <Uri>[];
      var openedBooking = false;
      final next = entry('n', 23, 59, 1);
      await mount(tester, NextUpCard(entry: next, onOpen: () => openedBooking = true,
        launcher: (uri) async { opened.add(uri); return true; }));
      expect(find.text('Fatima Khan'), findsOneWidget);
      expect(find.text('FK'), findsOneWidget);
      await tester.tap(find.text('Call'));
      await tester.tap(find.text('WhatsApp'));
      await tester.tap(find.text('Open'));
      expect(opened.map((u) => u.toString()), ['tel:+923001234567', 'https://wa.me/923001234567']);
      expect(openedBooking, isTrue);
    });

    testWidgets('asks to confirm a pending booking, and hides call buttons without a phone', (tester) async {
      await mount(tester, NextUpCard(entry: entry('n', 23, 59, 1, status: 'pending', phone: null, name: null), onOpen: () {}));
      expect(find.text('Confirm'), findsOneWidget);
      expect(find.text('To confirm'), findsOneWidget);
      expect(find.text('Walk-in'), findsOneWidget);
      expect(find.text('Call'), findsNothing);
    });
  });
}
