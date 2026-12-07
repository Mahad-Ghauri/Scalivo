/// Subscription plans, as `GET /businesses/:id/plan` returns them.
///
/// The table itself lives in shared/constants/plans.ts and the backend enforces
/// it; this side only displays it. Validated like the other owner contracts.
library;

import 'growth_models.dart';

/// Pro-only features, keyed as the API names them, with owner-facing labels.
const planFeatureLabels = <String, String>{
  'sequences': 'Several treatments in one visit',
  'deposits': 'Deposits',
  'dailyBriefing': 'Daily morning briefing',
  'calendarFeed': 'Live calendar feed',
  'auditReport': 'PDF activity report',
  'boost': 'Marketplace boost',
  'multiBranch': 'Extra branches',
};

String _plan(dynamic value) {
  if (value != 'growth' && value != 'pro') {
    throw const FormatException('Invalid plan');
  }
  return value as String;
}

int? _limit(dynamic value) => value == null ? null : wireCount(value);

class PlanLimits {
  const PlanLimits({
    required this.name,
    required this.priceMonthlyMinor,
    required this.priceYearlyMonthlyMinor,
    required this.maxStaff,
    required this.monthlyBookings,
    required this.monthlyCampaignMessages,
    required this.features,
  });

  final String name;
  final int priceMonthlyMinor;
  final int priceYearlyMonthlyMinor;

  /// null = unlimited.
  final int? maxStaff;
  final int? monthlyBookings;
  final int monthlyCampaignMessages;
  final Map<String, bool> features;

  factory PlanLimits.fromJson(Map<String, dynamic> json) {
    final raw = wireMap(json['features']);
    return PlanLimits(
      name: wireText(json['name'], max: 40),
      priceMonthlyMinor: wireCount(json['priceMonthlyMinor']),
      priceYearlyMonthlyMinor: wireCount(json['priceYearlyMonthlyMinor']),
      maxStaff: _limit(json['maxStaff']),
      monthlyBookings: _limit(json['monthlyBookings']),
      monthlyCampaignMessages: wireCount(json['monthlyCampaignMessages']),
      // Unknown keys from a newer backend are kept; missing ones read as off.
      features: {for (final e in raw.entries) e.key: wireBool(e.value)},
    );
  }
}

class PlanSummary {
  const PlanSummary({
    required this.plan,
    required this.effectivePlan,
    required this.trialEndsAt,
    required this.trialActive,
    required this.limits,
    required this.month,
    required this.bookings,
    required this.campaignMessages,
    required this.activeStaff,
    required this.overBookingAllowance,
  });

  /// What the business pays for. null = created before plans (treated as Pro).
  final String? plan;

  /// What it gets right now (Pro during a trial).
  final String effectivePlan;
  final DateTime? trialEndsAt;
  final bool trialActive;
  final PlanLimits limits;
  final String month;
  final int bookings;
  final int campaignMessages;
  final int activeStaff;
  final bool overBookingAllowance;

  bool get isPro => effectivePlan == 'pro';
  bool includes(String feature) => limits.features[feature] ?? false;

  /// Whole days left in the trial, rounded up; 0 once it has ended.
  int trialDaysLeft([DateTime? now]) {
    final end = trialEndsAt;
    if (end == null) return 0;
    final ms = end.difference(now ?? DateTime.now()).inMilliseconds;
    return ms <= 0 ? 0 : (ms / Duration.millisecondsPerDay).ceil();
  }

  factory PlanSummary.fromJson(Map<String, dynamic> json) {
    final usage = wireMap(json['usage']);
    final trial = json['trialEndsAt'];
    if (trial != null && trial is! String) {
      throw const FormatException('Invalid trial end');
    }
    return PlanSummary(
      plan: json['plan'] == null ? null : _plan(json['plan']),
      effectivePlan: _plan(json['effectivePlan']),
      trialEndsAt: trial == null ? null : DateTime.parse(trial as String),
      trialActive: wireBool(json['trialActive']),
      limits: PlanLimits.fromJson(wireMap(json['limits'])),
      month: wireText(usage['month'], max: 7),
      bookings: wireCount(usage['bookings']),
      campaignMessages: wireCount(usage['campaignMessages']),
      activeStaff: wireCount(usage['activeStaff']),
      overBookingAllowance: wireBool(json['overBookingAllowance']),
    );
  }
}
