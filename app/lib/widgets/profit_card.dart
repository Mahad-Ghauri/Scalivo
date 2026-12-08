import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../api/api_client.dart';
import '../format.dart';
import '../screens/expenses_screen.dart';
import '../theme.dart';
import 'owner_report_widgets.dart';

/// Revenue − expenses for one month, with a six-month trend.
///
/// Revenue here is the analytics page's own number (completed appointments),
/// so the two never disagree about the same month.
class ProfitCard extends StatefulWidget {
  const ProfitCard({
    super.key,
    required this.api,
    required this.businessId,
    required this.timezone,
  });
  final ApiClient api;
  final String businessId, timezone;
  @override
  State<ProfitCard> createState() => _ProfitCardState();
}

class _ProfitCardState extends State<ProfitCard>
    with AutomaticKeepAliveClientMixin {
  /// Kept when scrolled away or when the report above it reloads, so changing
  /// the analytics period never refetches (or resets) the month shown here.
  @override
  bool get wantKeepAlive => true;

  late String _month = currentBusinessMonth(widget.timezone);
  ProfitReport? _report;
  ApiException? _error;
  bool _loading = true;
  int _version = 0;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final version = ++_version;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final report = await widget.api.profit(widget.businessId, month: _month);
      if (!mounted || version != _version) return;
      setState(() {
        _report = report;
        _loading = false;
      });
    } on ApiException catch (error) {
      if (!mounted || version != _version) return;
      setState(() {
        _error = error;
        _loading = false;
      });
    }
  }

  Future<void> _openExpenses() async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => ExpensesScreen(initialMonth: _month),
      ),
    );
    if (mounted) await _load();
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final report = _report;
    return ReportSection(
      title: 'Profit',
      children: [
        MonthStepper(
          month: _month,
          onStep: _loading
              ? null
              : (delta) {
                  _month = shiftMonth(_month, delta);
                  _load();
                },
        ),
        if (_loading && report == null)
          const Padding(
            padding: EdgeInsets.all(16),
            child: Center(child: CircularProgressIndicator(color: Sc.teal)),
          ),
        if (_error != null)
          Text(_error!.message, style: const TextStyle(color: Sc.dangerText)),
        if (report != null && _error == null) ...[
          Text(
            signedMoney(report.profitMinor, money),
            key: const ValueKey('profit-total'),
            style: TextStyle(
              fontSize: 30,
              fontWeight: FontWeight.w600,
              color: report.profitMinor < 0 ? Sc.dangerText : Sc.ink,
            ),
          ),
          Text(
            report.marginRate == null
                ? 'No revenue this month yet'
                : '${(report.marginRate! * 100).round()}% of revenue kept',
            style: const TextStyle(color: Sc.slate),
          ),
          const SizedBox(height: 8),
          ReportMetric(label: 'Revenue', value: money(report.revenueMinor)),
          ReportMetric(label: 'Expenses', value: money(report.expensesMinor)),
          if (report.byCategory.isNotEmpty) ...[
            const SizedBox(height: 4),
            for (final row in report.byCategory)
              Padding(
                padding: const EdgeInsets.only(left: 12),
                child: ReportMetric(
                  label: expenseCategoryLabel(row.category),
                  value: money(row.amountMinor),
                ),
              ),
          ],
          const SizedBox(height: 12),
          _Trend(trend: report.trend),
        ],
        const SizedBox(height: 8),
        Align(
          alignment: Alignment.centerLeft,
          child: TextButton.icon(
            onPressed: _openExpenses,
            icon: const Icon(Icons.receipt_long_outlined),
            label: const Text('Manage expenses'),
          ),
        ),
      ],
    );
  }
}

/// Profit per month as bars around a zero line: up is kept, down is lost.
class _Trend extends StatelessWidget {
  const _Trend({required this.trend});
  final List<ProfitMonth> trend;

  @override
  Widget build(BuildContext context) {
    final largest = trend.fold<int>(
      0,
      (most, m) => math.max(most, m.profitMinor.abs()),
    );
    const half = 48.0;
    return Semantics(
      label: trend
          .map((m) => '${monthLabel(m.month)}: ${signedMoney(m.profitMinor, money)}')
          .join(', '),
      child: ExcludeSemantics(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            for (final m in trend)
              Expanded(
                child: Column(
                  children: [
                    SizedBox(
                      height: half * 2,
                      child: Column(
                        children: [
                          Expanded(
                            child: Align(
                              alignment: Alignment.bottomCenter,
                              child: _bar(m.profitMinor > 0 ? m.profitMinor : 0, largest, Sc.teal, half),
                            ),
                          ),
                          Container(height: 1, color: Sc.hairline),
                          Expanded(
                            child: Align(
                              alignment: Alignment.topCenter,
                              child: _bar(m.profitMinor < 0 ? -m.profitMinor : 0, largest, Sc.danger, half),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      monthLabel(m.month, short: true),
                      maxLines: 1,
                      overflow: TextOverflow.fade,
                      softWrap: false,
                      style: const TextStyle(color: Sc.slate, fontSize: 12),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _bar(int value, int largest, Color color, double half) => FractionallySizedBox(
    widthFactor: 0.55,
    child: Container(
      height: largest == 0 ? 0 : (value / largest) * (half - 1),
      decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(3)),
    ),
  );
}
