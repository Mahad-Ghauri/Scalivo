import 'package:flutter/material.dart';

import '../../theme.dart';
import '../../widgets/nav_row.dart';
import '../analytics_screen.dart';
import '../expenses_screen.dart';
import '../briefings_screen.dart';
import '../campaign_screen.dart';
import '../grow_screen.dart';
import '../loyalty_screen.dart';
import '../reviews_screen.dart';

/// Everything about winning and keeping customers, and seeing how it is going.
///
/// These used to sit in Settings next to the reminder schedule, where owners
/// did not think to look for them. They are things you use, not things you set.
class GrowTab extends StatelessWidget {
  const GrowTab({super.key});

  @override
  Widget build(BuildContext context) {
    void open(Widget screen) =>
        Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => screen));

    return ListView(
      padding: const EdgeInsets.only(bottom: 110),
      children: [
        const Text('Grow', style: TextStyle(fontSize: 34, fontWeight: FontWeight.w500, color: Sc.ink, letterSpacing: -0.2)),
        const SizedBox(height: 4),
        const Text('Get found, bring customers back, and see how you are doing.',
          style: TextStyle(fontSize: 13.5, color: Sc.slate)),
        const SizedBox(height: 22),
        NavSection(title: 'Get new customers', children: [
          NavRow(
            icon: Icons.link_rounded,
            label: 'Booking link & listing',
            detail: 'Share your link, print a QR poster, feature your listing',
            onTap: () => open(const GrowScreen()),
          ),
        ]),
        const SizedBox(height: 24),
        NavSection(title: 'Bring customers back', children: [
          NavRow(
            icon: Icons.campaign_outlined,
            label: 'Campaigns',
            detail: 'Message customers who have not been back in a while',
            onTap: () => open(const CampaignScreen()),
          ),
          NavRow(
            icon: Icons.card_giftcard_outlined,
            label: 'Loyalty rewards',
            detail: 'Points on every visit, and rewards to spend them on',
            onTap: () => open(const LoyaltyScreen()),
          ),
          NavRow(
            icon: Icons.star_outline_rounded,
            label: 'Reviews',
            detail: 'What customers said, and private alerts',
            onTap: () => open(const ReviewsScreen()),
          ),
        ]),
        const SizedBox(height: 24),
        NavSection(title: 'How you are doing', children: [
          NavRow(
            icon: Icons.insights_outlined,
            label: 'Analytics',
            detail: 'Revenue, appointments and trends',
            onTap: () => open(const AnalyticsScreen()),
          ),
          NavRow(
            icon: Icons.receipt_long_outlined,
            label: 'Expenses',
            detail: 'Rent, salaries and bills, and your real profit',
            onTap: () => open(const ExpensesScreen()),
          ),
          NavRow(
            icon: Icons.notifications_active_outlined,
            label: 'Briefings',
            detail: 'Daily summaries, weekly reports and alerts',
            onTap: () => open(const BriefingsScreen()),
          ),
        ]),
      ],
    );
  }
}
