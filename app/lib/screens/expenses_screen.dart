import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../api/api_client.dart';
import '../format.dart';
import '../state/auth_controller.dart';
import '../theme.dart';
import '../widgets/owner_report_widgets.dart';
import '../widgets/sc_button.dart';
import '../widgets/sc_field.dart';
import '../widgets/scalivo_logo.dart';
import '../widgets/states.dart';

/// 'YYYY-MM' for the business's current month.
String currentBusinessMonth(String timezone) {
  final today = startOfToday(timezone: timezone);
  return '${today.year}-${today.month.toString().padLeft(2, '0')}';
}

/// "1,250" or "1250.50" rupees → paisa. Null when it is not a positive amount.
int? parseRupeesToMinor(String input) {
  final text = input.replaceAll(',', '').replaceAll(' ', '').trim();
  final match = RegExp(r'^(\d{1,10})(?:\.(\d{1,2}))?$').firstMatch(text);
  if (match == null) return null;
  final minor =
      int.parse(match.group(1)!) * 100 +
      int.parse((match.group(2) ?? '0').padRight(2, '0'));
  return minor > 0 ? minor : null;
}

/// Paisa → what the owner typed: "1250" or "1250.50".
String minorToRupeesInput(int minor) => minor % 100 == 0
    ? '${minor ~/ 100}'
    : '${minor ~/ 100}.${(minor % 100).toString().padLeft(2, '0')}';

/// What the business spends, month by month. Owner-only on the server.
class ExpensesScreen extends StatefulWidget {
  const ExpensesScreen({super.key, this.initialMonth});
  final String? initialMonth;
  @override
  State<ExpensesScreen> createState() => _ExpensesScreenState();
}

class _ExpensesScreenState extends State<ExpensesScreen> {
  late final AuthController _auth = context.read<AuthController>();
  late String _month =
      widget.initialMonth ?? currentBusinessMonth(_auth.business!.timezone);
  final List<ExpenseItem> _items = [];
  int? _totalMinor;
  int _page = 1, _version = 0;
  bool _loading = true, _hasMore = false, _loadingMore = false;
  ApiException? _error;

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
      final page = await _auth.api.expenses(_auth.business!.id, month: _month);
      if (!mounted || version != _version) return;
      setState(() {
        _items
          ..clear()
          ..addAll(page.expenses);
        _totalMinor = page.totalMinor;
        _page = 1;
        _hasMore = page.hasMore;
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

  Future<void> _more() async {
    if (_loadingMore) return;
    final version = _version;
    setState(() => _loadingMore = true);
    try {
      final page = await _auth.api.expenses(
        _auth.business!.id,
        month: _month,
        page: _page + 1,
      );
      if (!mounted || version != _version) return;
      setState(() {
        _items.addAll(page.expenses);
        _page = page.page;
        _hasMore = page.hasMore;
      });
    } on ApiException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text(error.message)));
      }
    } finally {
      if (mounted) setState(() => _loadingMore = false);
    }
  }

  void _go(int delta) {
    _month = shiftMonth(_month, delta);
    _load();
  }

  Future<void> _edit(ExpenseItem? expense) async {
    final changed = await showExpenseSheet(
      context,
      api: _auth.api,
      businessId: _auth.business!.id,
      expense: expense,
      initialDate: expense == null
          ? _defaultDate()
          : parseIsoDate(expense.date),
    );
    if (mounted && changed) await _load();
  }

  /// A new expense in the month on screen: today if that is this month, else the 1st.
  DateTime _defaultDate() {
    final today = startOfToday(timezone: _auth.business!.timezone);
    final shown = parseIsoDate('$_month-01');
    return today.year == shown.year && today.month == shown.month
        ? DateTime(today.year, today.month, today.day)
        : shown;
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: Sc.paper,
    appBar: AppBar(
      title: const Text('Expenses'),
      backgroundColor: Sc.paper,
      surfaceTintColor: Sc.paper,
    ),
    floatingActionButton: FloatingActionButton.extended(
      onPressed: () => _edit(null),
      backgroundColor: Sc.teal,
      foregroundColor: Colors.white,
      icon: const Icon(Icons.add),
      label: const Text('Add expense'),
    ),
    body: RefreshIndicator(
      color: Sc.teal,
      onRefresh: _load,
      child: ListView(
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.fromLTRB(22, 12, 22, 100),
        children: [
          MonthStepper(month: _month, onStep: _loading ? null : _go),
          const SizedBox(height: 16),
          if (_error != null)
            ErrorState(
              centered: false,
              message: _error!.message,
              onRetry: _load,
            ),
          if (_loading)
            const Padding(
              padding: EdgeInsets.all(32),
              child: Center(child: LogoLoader()),
            )
          else if (_error == null) ...[
            ReportMetric(
              label: 'Spent in ${monthLabel(_month)}',
              value: money(_totalMinor ?? 0),
            ),
            const Divider(color: Sc.divider),
            if (_items.isEmpty)
              const EmptyState(
                icon: Icons.receipt_long_outlined,
                title: 'No expenses this month',
                message:
                    'Add rent, salaries, products and bills to see your real profit. Monthly costs only need adding once.',
              ),
            for (final item in _items)
              ListTile(
                contentPadding: EdgeInsets.zero,
                leading: Icon(
                  item.recurring
                      ? Icons.autorenew_rounded
                      : Icons.receipt_long_outlined,
                  color: Sc.teal,
                ),
                title: Text(expenseCategoryLabel(item.category)),
                subtitle: Text(
                  [
                    dayLabel(parseIsoDate(item.occursOn)),
                    if (item.recurring)
                      item.endMonth == null
                          ? 'Every month'
                          : 'Monthly until ${monthLabel(item.endMonth!)}',
                    if (item.note.isNotEmpty) item.note,
                  ].join(' · '),
                ),
                trailing: Text(
                  money(item.amountMinor),
                  style: const TextStyle(
                    color: Sc.ink,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                onTap: () => _edit(item),
              ),
            if (_hasMore)
              Padding(
                padding: const EdgeInsets.only(top: 12),
                child: ScButton(
                  label: 'Show more',
                  loading: _loadingMore,
                  loadingLabel: 'Loading',
                  onPressed: _more,
                ),
              ),
          ],
        ],
      ),
    ),
  );
}

/// ‹ March 2026 › — the month on screen, stepped one at a time.
class MonthStepper extends StatelessWidget {
  const MonthStepper({super.key, required this.month, required this.onStep});
  final String month;
  final void Function(int delta)? onStep;

  @override
  Widget build(BuildContext context) => Row(
    children: [
      IconButton(
        tooltip: 'Previous month',
        icon: const Icon(Icons.chevron_left_rounded),
        onPressed: onStep == null ? null : () => onStep!(-1),
      ),
      Expanded(
        child: Text(
          monthLabel(month),
          textAlign: TextAlign.center,
          style: const TextStyle(
            fontSize: 17,
            fontWeight: FontWeight.w600,
            color: Sc.ink,
          ),
        ),
      ),
      IconButton(
        tooltip: 'Next month',
        icon: const Icon(Icons.chevron_right_rounded),
        onPressed: onStep == null ? null : () => onStep!(1),
      ),
    ],
  );
}

/// Add or edit one expense. True when something was saved or deleted.
Future<bool> showExpenseSheet(
  BuildContext context, {
  required ApiClient api,
  required String businessId,
  required DateTime initialDate,
  ExpenseItem? expense,
}) async =>
    await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Sc.paper,
      builder: (_) => ExpenseSheet(
        api: api,
        businessId: businessId,
        expense: expense,
        initialDate: initialDate,
      ),
    ) ==
    true;

class ExpenseSheet extends StatefulWidget {
  const ExpenseSheet({
    super.key,
    required this.api,
    required this.businessId,
    required this.initialDate,
    this.expense,
  });
  final ApiClient api;
  final String businessId;
  final DateTime initialDate;
  final ExpenseItem? expense;
  @override
  State<ExpenseSheet> createState() => _ExpenseSheetState();
}

class _ExpenseSheetState extends State<ExpenseSheet> {
  late final _amount = TextEditingController(
    text: widget.expense == null
        ? ''
        : minorToRupeesInput(widget.expense!.amountMinor),
  );
  late final _note = TextEditingController(text: widget.expense?.note ?? '');
  late String _category = widget.expense?.category ?? 'supplies';
  late DateTime _date = widget.initialDate;
  late bool _recurring = widget.expense?.recurring ?? false;
  late String? _endMonth = widget.expense?.endMonth;
  bool _busy = false;
  String? _error, _amountError;

  @override
  void dispose() {
    _amount.dispose();
    _note.dispose();
    super.dispose();
  }

  String get _startMonth =>
      '${_date.year}-${_date.month.toString().padLeft(2, '0')}';

  Future<void> _pickDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _date,
      firstDate: DateTime(2000),
      lastDate: DateTime(2100),
    );
    if (picked == null || !mounted) return;
    setState(() {
      _date = picked;
      if (_endMonth != null && _endMonth!.compareTo(_startMonth) < 0) {
        _endMonth = _startMonth;
      }
    });
  }

  Future<void> _pickEndMonth() async {
    final picked = await showDatePicker(
      context: context,
      helpText: 'Last month it is paid',
      initialDate: _endMonth == null ? _date : parseIsoDate('$_endMonth-01'),
      firstDate: DateTime(_date.year, _date.month),
      lastDate: DateTime(2100),
    );
    if (picked == null || !mounted) return;
    setState(
      () => _endMonth =
          '${picked.year}-${picked.month.toString().padLeft(2, '0')}',
    );
  }

  Future<void> _save() async {
    if (_busy) return;
    final minor = parseRupeesToMinor(_amount.text);
    if (minor == null) {
      setState(() => _amountError = 'Enter an amount in rupees, above zero');
      return;
    }
    if (_note.text.trim().length > 280) {
      setState(() => _error = 'Keep the note under 280 characters');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
      _amountError = null;
    });
    try {
      await widget.api.saveExpense(
        widget.businessId,
        expenseId: widget.expense?.id,
        category: _category,
        amountMinor: minor,
        date: _date,
        note: _note.text,
        recurring: _recurring,
        endMonth: _endMonth,
      );
      if (mounted) Navigator.pop(context, true);
    } on ApiException catch (error) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _amountError = error.fieldErrors['amountMinor'];
        _error = _amountError == null ? error.message : null;
        if (error.fieldErrors.isNotEmpty && _amountError == null) {
          _error = error.fieldErrors.values.first;
        }
      });
    }
  }

  Future<void> _delete() async {
    final expense = widget.expense;
    if (expense == null || _busy) return;
    final ok = await confirmOwnerAction(
      context,
      'Delete this expense?',
      expense.recurring
          ? 'It is removed from every month it was counted in. To stop it from now on, set an end month instead.'
          : 'It is removed from your expenses and profit.',
      label: 'Delete',
    );
    if (!ok || !mounted) return;
    setState(() => _busy = true);
    try {
      await widget.api.deleteExpense(widget.businessId, expense.id);
      if (mounted) Navigator.pop(context, true);
    } on ApiException catch (error) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = error.message;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) => SafeArea(
    top: false,
    child: SingleChildScrollView(
      padding: EdgeInsets.fromLTRB(
        22,
        22,
        22,
        MediaQuery.viewInsetsOf(context).bottom + 22,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            widget.expense == null ? 'New expense' : 'Edit expense',
            style: const TextStyle(fontSize: 26, color: Sc.ink),
          ),
          const SizedBox(height: 20),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              for (final entry in kExpenseCategories.entries)
                ChoiceChip(
                  label: Text(entry.value),
                  selected: _category == entry.key,
                  onSelected: _busy
                      ? null
                      : (_) => setState(() => _category = entry.key),
                ),
            ],
          ),
          const SizedBox(height: 18),
          ScField(
            label: 'Amount (Rs)',
            controller: _amount,
            hint: '25,000',
            enabled: !_busy,
            errorText: _amountError,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
          ),
          const SizedBox(height: 12),
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.event_outlined, color: Sc.teal),
            title: Text(_recurring ? 'Starts' : 'Date'),
            subtitle: Text(dayLabel(_date)),
            trailing: const Icon(Icons.edit_calendar_outlined),
            onTap: _busy ? null : _pickDate,
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: const Text('Repeats every month'),
            subtitle: const Text('Rent, salaries, subscriptions'),
            value: _recurring,
            activeThumbColor: Sc.teal,
            onChanged: _busy
                ? null
                : (value) => setState(() {
                    _recurring = value;
                    if (!value) _endMonth = null;
                  }),
          ),
          if (_recurring)
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: const Icon(Icons.event_busy_outlined, color: Sc.teal),
              title: const Text('Ends'),
              subtitle: Text(
                _endMonth == null ? 'Still running' : monthLabel(_endMonth!),
              ),
              trailing: _endMonth == null
                  ? const Icon(Icons.edit_calendar_outlined)
                  : IconButton(
                      tooltip: 'Keep running',
                      icon: const Icon(Icons.close_rounded),
                      onPressed: _busy
                          ? null
                          : () => setState(() => _endMonth = null),
                    ),
              onTap: _busy ? null : _pickEndMonth,
            ),
          const SizedBox(height: 6),
          ScField(
            label: 'Note (optional)',
            controller: _note,
            hint: 'Electricity bill',
            enabled: !_busy,
            maxLength: 280,
            textCapitalization: TextCapitalization.sentences,
          ),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.only(top: 16),
              child: Text(_error!, style: const TextStyle(color: Sc.dangerText)),
            ),
          const SizedBox(height: 22),
          ScButton(
            label: 'Save expense',
            loading: _busy,
            loadingLabel: 'Saving',
            onPressed: _save,
          ),
          if (widget.expense != null) ...[
            const SizedBox(height: 10),
            ScButton(
              label: 'Delete expense',
              tone: ScButtonTone.danger,
              onPressed: _busy ? null : _delete,
            ),
          ],
        ],
      ),
    ),
  );
}
