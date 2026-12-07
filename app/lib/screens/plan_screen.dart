import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';

import '../api/api_client.dart';
import '../format.dart';
import '../state/auth_controller.dart';
import '../theme.dart';
import '../widgets/owner_report_widgets.dart';
import '../widgets/sc_button.dart';

/// The owner's plan: what it includes, this month's usage, and how to upgrade.
///
/// Billing is manual (admin/ADMIN_RESPONSIBILITIES.md), so "upgrade" opens an
/// email to the Scalivo team rather than a checkout.
class PlanScreen extends StatefulWidget {
  const PlanScreen({super.key, this.launcher});

  /// Opens the upgrade email. Injected in tests; defaults to the platform.
  final Future<bool> Function(Uri uri)? launcher;

  @override
  State<PlanScreen> createState() => _PlanScreenState();
}

class _PlanScreenState extends State<PlanScreen> {
  PlanSummary? _plan;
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
    final auth = context.read<AuthController>();
    try {
      final plan = await auth.api.plan(auth.business!.id);
      if (!mounted || version != _version) return;
      setState(() {
        _plan = plan;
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

  Future<void> _upgrade() async {
    final name = context.read<AuthController>().business?.name ?? 'my business';
    final uri = Uri(
      scheme: 'mailto',
      path: 'hello@scalivo.app',
      query: 'subject=${Uri.encodeComponent('Upgrade $name to Pro')}',
    );
    final open = widget.launcher ?? (u) => launchUrl(u, mode: LaunchMode.externalApplication);
    final opened = await open(uri);
    if (!opened && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Email hello@scalivo.app to upgrade.')),
      );
    }
  }

  String _headline(PlanSummary plan) {
    if (plan.trialActive) {
      final days = plan.trialDaysLeft();
      return 'You’re trying every Pro feature. $days ${days == 1 ? 'day' : 'days'} left.';
    }
    if (plan.plan == null) {
      return 'Your account was set up before plans, so it keeps every feature.';
    }
    return '${money(plan.limits.priceMonthlyMinor)}/month, or '
        '${money(plan.limits.priceYearlyMonthlyMinor)}/month billed yearly.';
  }

  @override
  Widget build(BuildContext context) {
    final plan = _plan;
    return OwnerReportPage(
      title: 'Plan',
      loading: _loading,
      error: _error,
      onRefresh: _load,
      children: [
        if (plan != null) ...[
          Text(
            plan.trialActive ? '${plan.limits.name} (trial)' : plan.limits.name,
            style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w500, color: Sc.ink),
          ),
          const SizedBox(height: 6),
          Text(_headline(plan), style: const TextStyle(fontSize: 15, color: Sc.inkMuted)),
          if (!plan.isPro || plan.trialActive) ...[
            const SizedBox(height: 18),
            ScButton(
              label: plan.trialActive ? 'Keep Pro' : 'Upgrade to Pro',
              onPressed: _upgrade,
            ),
          ],
          const SizedBox(height: 24),
          ReportSection(
            title: 'This month',
            children: [
              ReportMetric(
                label: 'Bookings',
                value: _usage(plan.bookings, plan.limits.monthlyBookings),
              ),
              ReportMetric(
                label: 'Campaign messages',
                value: _usage(plan.campaignMessages, plan.limits.monthlyCampaignMessages),
              ),
              ReportMetric(
                label: 'Active staff',
                value: _usage(plan.activeStaff, plan.limits.maxStaff),
              ),
            ],
          ),
          if (plan.overBookingAllowance)
            Container(
              margin: const EdgeInsets.only(bottom: 20),
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: Sc.warnBg,
                borderRadius: BorderRadius.circular(Sc.boxRadius),
              ),
              child: const Text(
                'You’ve passed this month’s booking allowance. Customers can still '
                'book as normal; Pro has no limit.',
                style: TextStyle(color: Sc.warnBody, fontSize: 14),
              ),
            ),
          ReportSection(
            title: 'Included',
            children: [
              for (final entry in planFeatureLabels.entries)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(
                    children: [
                      Icon(
                        plan.includes(entry.key) ? Icons.check_rounded : Icons.lock_outline_rounded,
                        size: 18,
                        color: plan.includes(entry.key) ? Sc.teal : Sc.slateLight,
                        semanticLabel: plan.includes(entry.key) ? 'Included' : 'Pro only',
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Text(
                          plan.includes(entry.key) ? entry.value : '${entry.value} (Pro)',
                          style: TextStyle(
                            fontSize: 15,
                            color: plan.includes(entry.key) ? Sc.ink : Sc.slateLight,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ],
      ],
    );
  }
}

String _usage(int used, int? limit) =>
    limit == null ? '$used (unlimited)' : '$used of $limit';

/// The small "Pro" marker shown next to a feature this business's plan lacks.
/// Tapping it opens the plan screen.
class ProBadge extends StatelessWidget {
  const ProBadge({super.key});

  @override
  Widget build(BuildContext context) => Semantics(
    button: true,
    label: 'Pro feature. See plans',
    child: InkWell(
      borderRadius: BorderRadius.circular(20),
      onTap: () => Navigator.of(context).push(
        MaterialPageRoute<void>(builder: (_) => const PlanScreen()),
      ),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(
          color: Sc.yellow.withValues(alpha: 0.25),
          borderRadius: BorderRadius.circular(20),
        ),
        child: const Text(
          'PRO',
          style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700, color: Sc.warnTitle, letterSpacing: 0.6),
        ),
      ),
    ),
  );
}
