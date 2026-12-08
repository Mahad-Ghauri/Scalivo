import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../api/api_client.dart';
import '../state/auth_controller.dart';
import '../theme.dart';
import '../widgets/sc_button.dart';
import '../widgets/sc_field.dart';
import '../widgets/states.dart';

/// Loyalty rewards (3.5): how customers earn points, and what they can spend
/// them on — "500 points → Free facial".
///
/// Only the business owner may change any of it. Anyone else sees the setup
/// read-only; the server refuses their writes either way.
class LoyaltyScreen extends StatefulWidget {
  const LoyaltyScreen({super.key});

  @override
  State<LoyaltyScreen> createState() => _LoyaltyScreenState();
}

class _LoyaltyScreenState extends State<LoyaltyScreen> {
  late final AuthController _auth = context.read<AuthController>();
  late final ApiClient _api = _auth.api;
  late final String _businessId = _auth.business!.id;
  late final bool _isOwner = (_auth.me?.role ?? 'owner') == 'owner';

  final _rate = TextEditingController();
  LoyaltySettings? _settings;
  ApiException? _error;
  bool _loading = true;
  bool _savingRate = false;
  int _version = 0;

  @override
  void initState() {
    super.initState();
    // Rebuild so "Save rate" appears as soon as the number differs.
    _rate.addListener(_rateChanged);
    _load();
  }

  void _rateChanged() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    _rate.removeListener(_rateChanged);
    _rate.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final version = ++_version;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final settings = await _api.loyaltySettings(_businessId);
      if (!mounted || version != _version) return;
      setState(() {
        _settings = settings;
        _rate.text = '${settings.pointsPer100}';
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

  void _toast(String text, {bool error = false}) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        behavior: SnackBarBehavior.floating,
        backgroundColor: error ? Sc.dangerTitle : null,
        content: Text(text),
      ),
    );
  }

  Future<void> _saveRate() async {
    final n = int.tryParse(_rate.text.trim());
    if (n == null || n < 1 || n > 100) {
      _toast('Points per Rs 100 must be a whole number from 1 to 100.', error: true);
      return;
    }
    setState(() => _savingRate = true);
    try {
      final settings = await _api.setLoyaltyRate(_businessId, n);
      if (!mounted) return;
      setState(() {
        _settings = settings;
        _savingRate = false;
      });
      _toast('Points rate saved.');
    } on ApiException catch (err) {
      if (!mounted) return;
      setState(() => _savingRate = false);
      _toast(err.message, error: true);
    }
  }

  Future<void> _edit(LoyaltyReward? reward) async {
    final saved = await showModalBottomSheet<bool>(
      context: context,
      backgroundColor: Sc.paper,
      isScrollControlled: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (_) =>
          RewardSheet(api: _api, businessId: _businessId, reward: reward),
    );
    if (mounted && saved == true) await _load();
  }

  @override
  Widget build(BuildContext context) {
    final settings = _settings;
    return Scaffold(
      backgroundColor: Sc.paper,
      appBar: AppBar(
        backgroundColor: Sc.paper,
        surfaceTintColor: Sc.paper,
        elevation: 0,
        iconTheme: const IconThemeData(color: Sc.ink),
        title: const Text(
          'Loyalty rewards',
          style: TextStyle(fontSize: 21, fontWeight: FontWeight.w500, color: Sc.ink),
        ),
      ),
      floatingActionButton: _isOwner && settings != null
          ? FloatingActionButton.extended(
              onPressed: () => _edit(null),
              backgroundColor: Sc.teal,
              foregroundColor: Colors.white,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
              elevation: 0,
              icon: const Icon(Icons.add_rounded, size: 22),
              label: const Text('Add reward'),
            )
          : null,
      // A reload after a save keeps the list on screen rather than flashing a spinner.
      body: _loading && settings == null
          ? const LoadingState()
          : settings == null
          ? ErrorState(
              title: 'Couldn’t load loyalty rewards',
              message: _error?.message ?? 'Check your connection and try again.',
              onRetry: _load,
            )
          : RefreshIndicator(
              color: Sc.teal,
              onRefresh: _load,
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.fromLTRB(22, 4, 22, 96),
                children: [
                  if (!_isOwner)
                    const Padding(
                      padding: EdgeInsets.only(bottom: 16),
                      child: Text(
                        'Only the business owner can change loyalty rewards.',
                        style: TextStyle(fontSize: 13, color: Sc.slate),
                      ),
                    ),
                  _rateSection(settings),
                  const SizedBox(height: 28),
                  const Text(
                    'Rewards',
                    style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: Sc.ink),
                  ),
                  const SizedBox(height: 4),
                  const Text(
                    'Customers are told on WhatsApp when they earn one. '
                    'Redeem it from their client profile at the visit.',
                    style: TextStyle(fontSize: 12.5, color: Sc.slate),
                  ),
                  const SizedBox(height: 12),
                  if (settings.rewards.isEmpty)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 18),
                      child: Text(
                        'No rewards yet. Add one, like “500 points → Free facial”.',
                        style: TextStyle(fontSize: 13.5, color: Sc.slate),
                      ),
                    ),
                  for (final reward in settings.rewards) _rewardRow(reward),
                ],
              ),
            ),
    );
  }

  Widget _rateSection(LoyaltySettings settings) {
    final dirty = _rate.text.trim() != '${settings.pointsPer100}';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Text(
          'How customers earn points',
          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: Sc.ink),
        ),
        const SizedBox(height: 4),
        const Text(
          'Points come from completed visits. Changing the rate recalculates every customer’s points.',
          style: TextStyle(fontSize: 12.5, color: Sc.slate),
        ),
        const SizedBox(height: 12),
        if (_isOwner) ...[
          ScField(
            label: 'Points for every Rs 100 spent',
            controller: _rate,
            hint: '1',
            enabled: !_savingRate,
            keyboardType: TextInputType.number,
          ),
          if (dirty) ...[
            const SizedBox(height: 12),
            ScButton(
              label: 'Save rate',
              loadingLabel: 'Saving',
              loading: _savingRate,
              onPressed: _saveRate,
            ),
          ],
        ] else
          Text(
            '${settings.pointsPer100} ${settings.pointsPer100 == 1 ? 'point' : 'points'} for every Rs 100 spent',
            style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: Sc.inkMuted),
          ),
      ],
    );
  }

  Widget _rewardRow(LoyaltyReward reward) {
    return InkWell(
      onTap: _isOwner ? () => _edit(reward) : null,
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 56),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 10),
          child: Opacity(
            opacity: reward.active ? 1 : 0.55,
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        reward.active ? reward.name : '${reward.name} (off)',
                        style: const TextStyle(fontSize: 14.5, fontWeight: FontWeight.w600, color: Sc.ink),
                      ),
                      if (reward.description != null) ...[
                        const SizedBox(height: 2),
                        Text(
                          reward.description!,
                          style: const TextStyle(fontSize: 12.5, color: Sc.slate),
                        ),
                      ],
                    ],
                  ),
                ),
                const SizedBox(width: 12),
                Text(
                  '${reward.pointsCost} pts',
                  style: const TextStyle(fontSize: 13.5, fontWeight: FontWeight.w700, color: Sc.teal),
                ),
                if (_isOwner) ...[
                  const SizedBox(width: 4),
                  const Icon(Icons.chevron_right_rounded, color: Sc.slateLight),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// Add or edit one reward. Pops `true` when something was saved or removed.
class RewardSheet extends StatefulWidget {
  const RewardSheet({
    super.key,
    required this.api,
    required this.businessId,
    this.reward,
  });

  final ApiClient api;
  final String businessId;
  final LoyaltyReward? reward;

  @override
  State<RewardSheet> createState() => _RewardSheetState();
}

class _RewardSheetState extends State<RewardSheet> {
  late final _name = TextEditingController(text: widget.reward?.name ?? '');
  late final _points = TextEditingController(
    text: widget.reward == null ? '' : '${widget.reward!.pointsCost}',
  );
  late final _description = TextEditingController(
    text: widget.reward?.description ?? '',
  );
  late bool _active = widget.reward?.active ?? true;
  bool _busy = false;
  String? _error;
  Map<String, String> _fieldErrors = const {};

  @override
  void dispose() {
    _name.dispose();
    _points.dispose();
    _description.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    final name = _name.text.trim();
    final points = int.tryParse(_points.text.trim());
    final errors = <String, String>{
      if (name.isEmpty) 'name': 'Give the reward a name',
      if (points == null || points < 1) 'pointsCost': 'A whole number above zero',
    };
    if (errors.isNotEmpty) {
      setState(() => _fieldErrors = errors);
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
      _fieldErrors = const {};
    });
    final description = _description.text.trim();
    try {
      await widget.api.saveLoyaltyReward(
        widget.businessId,
        rewardId: widget.reward?.id,
        name: name,
        pointsCost: points,
        description: description.isEmpty ? null : description,
        clearDescription: description.isEmpty,
        active: _active,
      );
      if (mounted) Navigator.of(context).pop(true);
    } on ApiException catch (err) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = err.message;
        _fieldErrors = err.fieldErrors;
      });
    }
  }

  Future<void> _remove() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        title: Text('Remove “${widget.reward!.name}”?'),
        content: const Text('Past redemptions keep their name. Customers will no longer see it.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(dialogContext, false), child: const Text('Keep')),
          TextButton(onPressed: () => Navigator.pop(dialogContext, true), child: const Text('Remove')),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    setState(() => _busy = true);
    try {
      await widget.api.deleteLoyaltyReward(widget.businessId, widget.reward!.id);
      if (mounted) Navigator.of(context).pop(true);
    } on ApiException catch (err) {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _error = err.message;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final insets = MediaQuery.of(context).viewInsets.bottom;
    return Padding(
      padding: EdgeInsets.only(bottom: insets),
      child: SafeArea(
        top: false,
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(22, 14, 22, 20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Center(
                child: Container(
                  width: 38,
                  height: 4,
                  decoration: BoxDecoration(
                    color: Sc.hairline,
                    borderRadius: BorderRadius.circular(2),
                  ),
                ),
              ),
              const SizedBox(height: 20),
              Text(
                widget.reward == null ? 'New reward' : 'Edit reward',
                style: const TextStyle(fontSize: 26, fontWeight: FontWeight.w500, color: Sc.ink, letterSpacing: -0.2),
              ),
              const SizedBox(height: 22),
              ScField(
                label: 'Reward',
                controller: _name,
                hint: 'Free facial',
                maxLength: 60,
                enabled: !_busy,
                errorText: _fieldErrors['name'],
                textCapitalization: TextCapitalization.sentences,
              ),
              const SizedBox(height: 18),
              ScField(
                label: 'Points needed',
                controller: _points,
                hint: '500',
                enabled: !_busy,
                errorText: _fieldErrors['pointsCost'],
                keyboardType: TextInputType.number,
              ),
              const SizedBox(height: 18),
              ScField(
                label: 'Details (optional)',
                controller: _description,
                hint: 'Any 60-minute facial',
                helper: 'Shown to customers on their page.',
                maxLength: 200,
                enabled: !_busy,
                errorText: _fieldErrors['description'],
              ),
              const SizedBox(height: 8),
              SwitchListTile.adaptive(
                contentPadding: EdgeInsets.zero,
                value: _active,
                activeTrackColor: Sc.teal,
                onChanged: _busy ? null : (v) => setState(() => _active = v),
                title: const Text('Offer to customers', style: TextStyle(fontSize: 14, color: Sc.ink)),
                subtitle: const Text(
                  'Off keeps it here but hides it from customers.',
                  style: TextStyle(fontSize: 12, color: Sc.slate),
                ),
              ),
              if (_error != null) ...[
                const SizedBox(height: 8),
                Text(_error!, style: const TextStyle(fontSize: 13, color: Sc.dangerText)),
              ],
              const SizedBox(height: 18),
              ScButton(label: 'Save reward', loadingLabel: 'Saving', loading: _busy, onPressed: _save),
              if (widget.reward != null) ...[
                const SizedBox(height: 8),
                TextButton(
                  onPressed: _busy ? null : _remove,
                  style: TextButton.styleFrom(minimumSize: const Size(48, 48)),
                  child: const Text('Remove reward', style: TextStyle(color: Sc.dangerText)),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }
}
