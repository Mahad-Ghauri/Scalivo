/// Expenses and profit — the owner's money going out, and what is left.
library;

import 'growth_models.dart';

/// Wire names, in the order the picker shows them.
const kExpenseCategories = <String, String>{
  'rent': 'Rent',
  'salaries': 'Salaries',
  'supplies': 'Products & supplies',
  'utilities': 'Utilities',
  'marketing': 'Marketing',
  'equipment': 'Equipment',
  'other': 'Other',
};

String expenseCategoryLabel(String category) =>
    kExpenseCategories[category] ?? 'Other';

/// Profit can be negative, so it is not a count.
int _wireSigned(dynamic value) {
  if (value is! int || value.abs() > 9007199254740991) {
    throw const FormatException('Invalid amount');
  }
  return value;
}

final _isoDay = RegExp(r'^\d{4}-\d{2}-\d{2}$');
final _isoMonth = RegExp(r'^\d{4}-\d{2}$');

String _day(dynamic value) {
  final text = wireText(value, max: 10);
  if (!_isoDay.hasMatch(text)) throw const FormatException('Invalid date');
  return text;
}

String _month(dynamic value) {
  final text = wireText(value, max: 7);
  if (!_isoMonth.hasMatch(text)) throw const FormatException('Invalid month');
  return text;
}

class ExpenseItem {
  const ExpenseItem({
    required this.id,
    required this.category,
    required this.amountMinor,
    required this.date,
    required this.occursOn,
    this.note = '',
    this.recurring = false,
    this.endMonth,
  });

  ExpenseItem.fromJson(Map<String, dynamic> json)
    : id = wireText(json['id'], max: 40),
      category = wireText(json['category'], max: 20),
      amountMinor = wireCount(json['amountMinor']),
      date = _day(json['date']),
      occursOn = _day(json['occursOn'] ?? json['date']),
      note = wireText(json['note'] ?? '', max: 280),
      recurring = wireBool(json['recurring']),
      endMonth = json['endMonth'] == null ? null : _month(json['endMonth']);

  final String id, category, date, occursOn, note;
  final int amountMinor;
  final bool recurring;
  final String? endMonth;
}

class ExpensePage {
  ExpensePage.fromJson(Map<String, dynamic> json)
    : expenses = wireList(json['expenses'], ExpenseItem.fromJson, 100),
      totalMinor = json['totalMinor'] == null
          ? null
          : wireCount(json['totalMinor']),
      page = wireCount(json['page']),
      pageSize = wireCount(json['pageSize']),
      total = wireCount(json['total']);
  final List<ExpenseItem> expenses;
  final int? totalMinor;
  final int page, pageSize, total;
  bool get hasMore => page * pageSize < total;
}

class ProfitMonth {
  ProfitMonth.fromJson(Map<String, dynamic> json)
    : month = _month(json['month']),
      revenueMinor = wireCount(json['revenueMinor']),
      expensesMinor = wireCount(json['expensesMinor']),
      profitMinor = _wireSigned(json['profitMinor']);
  final String month;
  final int revenueMinor, expensesMinor, profitMinor;
}

class ProfitReport extends ProfitMonth {
  ProfitReport.fromJson(super.json)
    : marginRate = _margin(json['marginRate']),
      byCategory = wireList(
        json['byCategory'],
        (row) => (
          category: wireText(row['category'], max: 20),
          amountMinor: wireCount(row['amountMinor']),
        ),
        20,
      ),
      trend = wireList(json['trend'], ProfitMonth.fromJson, 12),
      super.fromJson();

  /// Profit over revenue. Can be below zero; null with no revenue.
  final double? marginRate;
  final List<({String category, int amountMinor})> byCategory;
  final List<ProfitMonth> trend;

  static double? _margin(dynamic value) {
    if (value == null) return null;
    if (value is! num || !value.isFinite) {
      throw const FormatException('Invalid rate');
    }
    return value.toDouble();
  }
}

/// 'Rs 8,000' or '-Rs 8,000' — [money] only knows positive amounts.
String signedMoney(int minor, String Function(int) money) =>
    minor < 0 ? '-${money(-minor)}' : money(minor);

const _monthNames = [
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December',
];

/// '2026-03' → 'March 2026'; short: 'Mar'.
String monthLabel(String month, {bool short = false}) {
  final year = month.substring(0, 4);
  final name = _monthNames[int.parse(month.substring(5, 7)) - 1];
  return short ? name.substring(0, 3) : '$name $year';
}

/// 'YYYY-MM', `delta` months away.
String shiftMonth(String month, int delta) {
  final d = DateTime(
    int.parse(month.substring(0, 4)),
    int.parse(month.substring(5, 7)) + delta,
  );
  return '${d.year}-${d.month.toString().padLeft(2, '0')}';
}
