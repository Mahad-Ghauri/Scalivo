/// Loyalty rewards (3.5): the owner's rewards and one customer's points.
///
/// Only the business owner may change rewards, the rate, or redeem. The server
/// enforces it; the screens hide the controls from anyone else.
library;

import 'growth_models.dart';

String? _optionalText(dynamic value, {int max = 2000}) =>
    value == null ? null : wireText(value, max: max);

class LoyaltyReward {
  const LoyaltyReward({
    required this.id,
    required this.name,
    required this.pointsCost,
    this.description,
    this.active = true,
    this.affordable = false,
  });

  LoyaltyReward.fromJson(Map<String, dynamic> json)
    : id = wireText(json['id'], max: 40),
      name = wireText(json['name'], max: 60),
      pointsCost = wireCount(json['pointsCost']),
      description = _optionalText(json['description'], max: 200),
      active = json['active'] == null ? true : wireBool(json['active']),
      affordable = json['affordable'] == null
          ? false
          : wireBool(json['affordable']);

  final String id;
  final String name;
  final int pointsCost;
  final String? description;

  /// Inactive rewards are kept for the owner but offered to nobody.
  final bool active;

  /// Only on a customer's view: their balance covers it.
  final bool affordable;
}

class LoyaltySettings {
  const LoyaltySettings({required this.pointsPer100, required this.rewards});

  LoyaltySettings.fromJson(Map<String, dynamic> json)
    : pointsPer100 = wireCount(json['pointsPer100']),
      rewards = wireList(json['rewards'], LoyaltyReward.fromJson, 100);

  final int pointsPer100;
  final List<LoyaltyReward> rewards;
}

class LoyaltyRedemption {
  const LoyaltyRedemption({
    required this.id,
    required this.rewardName,
    required this.points,
    required this.redeemedAt,
    this.undoneAt,
    this.undoable = false,
  });

  LoyaltyRedemption.fromJson(Map<String, dynamic> json)
    : id = wireText(json['id'], max: 40),
      rewardName = wireText(json['rewardName'], max: 60),
      points = wireCount(json['points']),
      redeemedAt = wireDate(json['redeemedAt']),
      undoneAt = json['undoneAt'] == null ? null : wireDate(json['undoneAt']),
      undoable = wireBool(json['undoable']);

  final String id;
  final String rewardName;
  final int points;
  final DateTime redeemedAt;
  final DateTime? undoneAt;

  /// Still inside the 24-hour undo window and not undone.
  final bool undoable;
}

class ClientLoyalty {
  const ClientLoyalty({
    required this.pointsPer100,
    required this.earned,
    required this.redeemed,
    required this.balance,
    this.rewards = const [],
    this.redemptions = const [],
  });

  ClientLoyalty.fromJson(Map<String, dynamic> json)
    : pointsPer100 = wireCount(json['pointsPer100']),
      earned = wireCount(json['earned']),
      redeemed = wireCount(json['redeemed']),
      balance = wireCount(json['balance']),
      rewards = wireList(json['rewards'], LoyaltyReward.fromJson, 100),
      redemptions = wireList(
        json['redemptions'],
        LoyaltyRedemption.fromJson,
        100,
      );

  final int pointsPer100;
  final int earned;
  final int redeemed;
  final int balance;
  final List<LoyaltyReward> rewards;
  final List<LoyaltyRedemption> redemptions;

  /// The cheapest reward the balance does not cover yet.
  LoyaltyReward? get nextReward {
    for (final reward in rewards) {
      if (!reward.affordable) return reward;
    }
    return null;
  }
}
