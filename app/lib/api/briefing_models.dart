import 'growth_models.dart';

/// Bodies longer than this are folded behind "Show more". Must match
/// BRIEFING_PREVIEW_CHARS in shared/types/agent.ts: the backend only counts
/// "Show more" as a signal on briefings that were actually folded.
const kBriefingPreviewChars = 160;

const kBriefingFrequencies = ['auto', 'daily', 'notable'];
const kBriefingDetails = ['auto', 'short', 'full'];

String _oneOf(dynamic value, List<String> allowed) {
  final text = wireText(value, max: 20);
  if (!allowed.contains(text)) throw const FormatException('Invalid choice');
  return text;
}

/// What the owner has done with recent briefings (the Learning Layer's input).
class BriefingEngagement {
  BriefingEngagement.fromJson(Map<String, dynamic> json)
    : days = wireCount(json['days']),
      sent = wireCount(json['sent']),
      opened = wireCount(json['opened']),
      openRate = wireRate(json['openRate']),
      fromPush = wireCount(json['fromPush']),
      medianMinutesToOpen = json['medianMinutesToOpen'] == null
          ? null
          : wireCount(json['medianMinutesToOpen']),
      expanded = wireCount(json['expanded']),
      acted = wireCount(json['acted']);
  final int days, sent, opened, fromPush, expanded, acted;
  final double? openRate;
  final int? medianMinutesToOpen;
}

class BriefingAdaptationChange {
  BriefingAdaptationChange.fromJson(Map<String, dynamic> json)
    : at = wireDate(json['at']),
      field = _oneOf(json['field'], const ['frequency', 'detail']),
      reason = wireText(json['reason'], max: 300),
      by = _oneOf(json['by'], const ['learning', 'owner']);
  final DateTime at;
  final String field, reason, by;
}

/// What the agent has learned, and the one sentence that explains it.
class AgentLearning {
  AgentLearning.fromJson(Map<String, dynamic> json)
    : cadence = _oneOf(json['cadence'], const ['daily', 'notable']),
      detail = _oneOf(json['detail'], const ['short', 'full']),
      engagement = BriefingEngagement.fromJson(wireMap(json['engagement'])),
      lastChange = json['lastChange'] == null
          ? null
          : BriefingAdaptationChange.fromJson(wireMap(json['lastChange'])),
      notice = json['notice'] == null
          ? null
          : wireText(json['notice'], max: 600);
  final String cadence, detail;
  final BriefingEngagement engagement;
  final BriefingAdaptationChange? lastChange;
  final String? notice;
}

class AgentSettings {
  AgentSettings.fromJson(Map<String, dynamic> json)
    : enabled = wireBool(json['enabled']),
      hour = wireCount(json['hour']),
      // Optional on the wire: a backend from before the Learning Layer reads
      // as "automatic", which is what it effectively was.
      frequency = json['frequency'] == null
          ? 'auto'
          : _oneOf(json['frequency'], kBriefingFrequencies),
      detail = json['detail'] == null
          ? 'auto'
          : _oneOf(json['detail'], kBriefingDetails),
      learning = json['learning'] == null
          ? null
          : AgentLearning.fromJson(wireMap(json['learning'])) {
    if (hour < 5 || hour > 11) {
      throw const FormatException('Invalid briefing hour');
    }
  }
  final bool enabled;
  final int hour;
  final String frequency, detail;
  final AgentLearning? learning;
}

class BriefingAction {
  BriefingAction.fromJson(Map<String, dynamic> json)
    : label = wireText(json['label'], max: 120),
      href = wireText(json['href'], max: 200);
  final String label, href;
}

class Briefing {
  Briefing.fromJson(Map<String, dynamic> json)
    : id = wireText(json['id'], max: 24),
      kind = wireText(json['kind'], max: 10),
      headline = wireText(json['headline'], max: 200),
      body = wireText(json['body'], max: 700),
      scheduledFor = wireDate(json['scheduledFor']),
      phrasedBy = wireText(json['phrasedBy'], max: 10),
      readAt = json['readAt'] == null ? null : wireDate(json['readAt']),
      fullBody = json['fullBody'] == null
          ? null
          : wireText(json['fullBody'], max: 700),
      actions = wireList(json['actions'], BriefingAction.fromJson, 4) {
    if (!RegExp(r'^[a-fA-F0-9]{24}$').hasMatch(id) ||
        !['daily', 'weekly', 'alert'].contains(kind) ||
        !['gemini', 'template'].contains(phrasedBy)) {
      throw const FormatException('Invalid briefing');
    }
  }
  final String id, kind, headline, body, phrasedBy;
  final DateTime scheduledFor;
  final DateTime? readAt;
  final List<BriefingAction> actions;

  /// The whole text behind a short briefing's "Show more"; null when [body] is it.
  final String? fullBody;

  /// Shown behind "Show more" — a short briefing, or a long one.
  bool get folded =>
      fullBody != null || body.length > kBriefingPreviewChars;

  String get preview => fullBody != null || !folded
      ? body
      : '${body.substring(0, kBriefingPreviewChars).trimRight()}…';

  String get fullText => fullBody ?? body;
}

class BriefingFeed {
  BriefingFeed.fromJson(Map<String, dynamic> json)
    : settings = AgentSettings.fromJson(wireMap(json['settings'])),
      briefings = wireList(json['briefings'], Briefing.fromJson, 20),
      unread = wireCount(json['unread']);
  final AgentSettings settings;
  final List<Briefing> briefings;
  final int unread;
}
