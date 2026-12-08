import 'package:flutter/material.dart';

import '../api/api_client.dart';
import '../format.dart';
import '../theme.dart';

/// A customer's points on their profile (3.5): balance, rewards they can have
/// now, and what they have redeemed.
///
/// Loads on its own, so the rest of the profile never waits on it and a
/// failure here hides one card rather than the screen. Redeem and Undo show
/// only for the owner ([canRedeem]); the server refuses anyone else.
class ClientLoyaltyCard extends StatefulWidget {
  const ClientLoyaltyCard({
    super.key,
    required this.api,
    required this.businessId,
    required this.clientId,
    required this.canRedeem,
  });

  final ApiClient api;
  final String businessId;
  final String clientId;
  final bool canRedeem;

  @override
  State<ClientLoyaltyCard> createState() => ClientLoyaltyCardState();
}

class ClientLoyaltyCardState extends State<ClientLoyaltyCard> {
  ClientLoyalty? _loyalty;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    reload();
  }

  /// Called by the profile's pull-to-refresh.
  Future<void> reload() async {
    try {
      final loyalty = await widget.api.clientLoyalty(widget.businessId, widget.clientId);
      if (mounted) setState(() => _loyalty = loyalty);
    } on ApiException {
      // Points are secondary on this screen; it stays as it was.
    }
  }

  void _toast(String text, {bool error = false}) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        behavior: SnackBarBehavior.floating,
        backgroundColor: error ? Sc.dangerTitle : null,
        content: Text(text),
      ),
    );
  }

  Future<void> _redeem(LoyaltyReward reward) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text('Redeem ${reward.name}?'),
        content: Text('${reward.pointsCost} points will be deducted. You can undo this for 24 hours.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(dialogContext, false), child: const Text('Cancel')),
          TextButton(onPressed: () => Navigator.pop(dialogContext, true), child: const Text('Redeem')),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    await _run(
      () => widget.api.redeemLoyaltyReward(widget.businessId, widget.clientId, reward.id),
      '${reward.name} redeemed.',
    );
  }

  Future<void> _undo(LoyaltyRedemption redemption) => _run(
    () => widget.api.undoLoyaltyRedemption(widget.businessId, widget.clientId, redemption.id),
    'Redemption undone. Points returned.',
  );

  Future<void> _run(Future<ClientLoyalty> Function() call, String done) async {
    setState(() => _busy = true);
    try {
      final loyalty = await call();
      if (!mounted) return;
      setState(() {
        _loyalty = loyalty;
        _busy = false;
      });
      _toast(done);
    } on ApiException catch (err) {
      if (!mounted) return;
      setState(() => _busy = false);
      _toast(err.message, error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final loyalty = _loyalty;
    if (loyalty == null) return const SizedBox.shrink();
    final next = loyalty.nextReward;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          'Loyalty',
          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: Sc.ink),
        ),
        const SizedBox(height: 10),
        Container(
          decoration: BoxDecoration(
            color: Sc.tealSurface,
            borderRadius: BorderRadius.circular(Sc.boxRadius),
            border: Border.all(color: Sc.divider),
          ),
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 8),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Wrap(
                spacing: 18,
                runSpacing: 6,
                crossAxisAlignment: WrapCrossAlignment.end,
                children: [
                  Semantics(
                    label: '${loyalty.balance} points',
                    excludeSemantics: true,
                    child: Text.rich(
                      TextSpan(
                        children: [
                          TextSpan(
                            text: '${loyalty.balance}',
                            style: const TextStyle(fontSize: 24, fontWeight: FontWeight.w700, color: Sc.teal),
                          ),
                          const TextSpan(
                            text: ' points',
                            style: TextStyle(fontSize: 13, color: Sc.slate),
                          ),
                        ],
                      ),
                    ),
                  ),
                  Text(
                    '${loyalty.earned} earned · ${loyalty.redeemed} redeemed',
                    style: const TextStyle(fontSize: 12.5, color: Sc.slate),
                  ),
                ],
              ),
              if (next != null) ...[
                const SizedBox(height: 4),
                Text(
                  '${next.pointsCost - loyalty.balance} to go for ${next.name}',
                  style: const TextStyle(fontSize: 12.5, color: Sc.inkMuted),
                ),
              ],
              const SizedBox(height: 6),
              if (loyalty.rewards.isEmpty)
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 8),
                  child: Text(
                    'No rewards set up yet. Add them under Grow → Loyalty rewards.',
                    style: TextStyle(fontSize: 12.5, color: Sc.slate),
                  ),
                ),
              for (final reward in loyalty.rewards) _rewardRow(reward),
              if (loyalty.redemptions.isNotEmpty) ...[
                const Divider(height: 18, color: Sc.divider),
                const Text(
                  'REDEEMED',
                  style: TextStyle(fontSize: 10.5, fontWeight: FontWeight.w600, letterSpacing: 0.4, color: Sc.slateLight),
                ),
                for (final r in loyalty.redemptions) _redemptionRow(r),
              ],
            ],
          ),
        ),
      ],
    );
  }

  Widget _rewardRow(LoyaltyReward reward) {
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 48),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  reward.name,
                  style: TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                    color: reward.affordable ? Sc.ink : Sc.slate,
                  ),
                ),
                Text('${reward.pointsCost} points', style: const TextStyle(fontSize: 12, color: Sc.slate)),
              ],
            ),
          ),
          if (reward.affordable && widget.canRedeem)
            TextButton(
              onPressed: _busy ? null : () => _redeem(reward),
              style: TextButton.styleFrom(minimumSize: const Size(64, 48)),
              child: const Text('Redeem', style: TextStyle(fontWeight: FontWeight.w700, color: Sc.teal)),
            )
          else if (reward.affordable)
            const Text('Earned', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: Sc.teal)),
        ],
      ),
    );
  }

  Widget _redemptionRow(LoyaltyRedemption r) {
    final undone = r.undoneAt != null;
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 40),
      child: Row(
        children: [
          Expanded(
            child: Text(
              '${r.rewardName} · ${r.points} pts · ${dayLabel(r.redeemedAt)}${undone ? ' · undone' : ''}',
              style: TextStyle(
                fontSize: 12.5,
                color: undone ? Sc.slateLight : Sc.inkMuted,
                decoration: undone ? TextDecoration.lineThrough : null,
              ),
            ),
          ),
          if (r.undoable && widget.canRedeem)
            TextButton(
              onPressed: _busy ? null : () => _undo(r),
              style: TextButton.styleFrom(minimumSize: const Size(48, 40)),
              child: const Text('Undo', style: TextStyle(color: Sc.dangerText)),
            ),
        ],
      ),
    );
  }
}
