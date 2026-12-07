import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../api/models.dart';
import '../../format.dart';
import '../../state/clients_controller.dart';
import '../../theme.dart';
import '../../widgets/client_tag.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../state/auth_controller.dart';
import '../client_import_screen.dart';
import '../client_profile_screen.dart';
import '../follow_ups_screen.dart';

/// Everyone who has ever booked, and nothing anyone typed.
///
/// The whole list is a by-product: profiles are created and enriched by booking
/// events, so an owner who has never opened this screen still has a complete
/// customer database the day they do. That is the claim the screen has to make
/// legible, which is why the empty state explains where the rows come from
/// rather than offering an "Add customer" button that would undermine it.

class ClientsTab extends StatefulWidget {
  const ClientsTab({super.key});

  @override
  State<ClientsTab> createState() => _ClientsTabState();
}

class _ClientsTabState extends State<ClientsTab> {
  final _search = TextEditingController();

  /// Open follow-ups due within the week: the people to message first.
  List<FollowUpListItem> _due = const [];

  Future<void> _loadDue() async {
    final auth = context.read<AuthController>();
    final business = auth.business;
    if (business == null) return;
    try {
      final items = await auth.api.followUps(business.id);
      final cutoff = DateTime.now().add(const Duration(days: 7));
      if (!mounted) return;
      setState(() => _due = [...items.where((f) => f.dueAt.isBefore(cutoff))]
        ..sort((a, b) => a.dueAt.compareTo(b.dueAt)));
    } catch (_) {
      // The strip is a shortcut; the Follow-ups screen shows the real error.
    }
  }

  Future<void> _refresh(ClientsController controller) => Future.wait([controller.load(), _loadDue()]);

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final controller = context.read<ClientsController>();
      if (controller.clients.isEmpty && controller.error == null) controller.load();
      _loadDue();
    });
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final controller = context.watch<ClientsController>();
    if (MediaQuery.textScalerOf(context).scale(14) <= 20) return _premium(controller);

    final header = Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          crossAxisAlignment: CrossAxisAlignment.baseline,
          textBaseline: TextBaseline.alphabetic,
          children: [
            const Expanded(
              child: Text(
                'Clients',
                style: TextStyle(
                  fontSize: 34,
                  fontWeight: FontWeight.w500,
                  color: Sc.ink,
                  letterSpacing: -0.2,
                ),
              ),
            ),
            if (controller.total > 0)
              Text(
                '${controller.total}',
                style: const TextStyle(
                  fontSize: 13,
                  fontWeight: FontWeight.w500,
                  color: Sc.slate,
                ),
              ),
          ],
        ),
        const SizedBox(height: 12),
        _shortcuts(controller),
        const SizedBox(height: 14),
        _searchField(controller),
        const SizedBox(height: 12),
        _tagFilter(controller),
        const SizedBox(height: 14),
      ],
    );
    return _list(controller, header);
  }

  /// The two client jobs that are not "find one person": who is due back, and
  /// bringing a list in from a spreadsheet. Both used to live in Settings.
  Widget _shortcuts(ClientsController controller) {
    Widget action(IconData icon, String label, VoidCallback onTap) => Expanded(
      child: OutlinedButton.icon(
        onPressed: onTap,
        icon: Icon(icon, size: 18),
        label: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis),
        style: OutlinedButton.styleFrom(
          foregroundColor: Sc.teal,
          minimumSize: const Size(0, 48),
          side: const BorderSide(color: Sc.fieldBorder),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(Sc.buttonRadius)),
        ),
      ),
    );
    return Row(children: [
      action(Icons.event_repeat_rounded, 'Follow-ups', () => Navigator.of(context).push(
        MaterialPageRoute<void>(builder: (_) => const FollowUpsScreen()))),
      const SizedBox(width: 10),
      action(Icons.upload_file_outlined, 'Import', () async {
        await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const ClientImportScreen()));
        if (mounted) controller.load();
      }),
    ]);
  }

  Widget _searchField(ClientsController controller) {
    return Container(
      decoration: BoxDecoration(
        color: Sc.chipFill,
        borderRadius: BorderRadius.circular(4),
        border: Border.all(color: Sc.divider),
      ),
      padding: const EdgeInsets.symmetric(horizontal: 13),
      child: Row(
        children: [
          const Icon(Icons.search_rounded, size: 18, color: Sc.slateLight),
          const SizedBox(width: 9),
          Expanded(
            child: TextField(
              controller: _search,
              onChanged: controller.search,
              style: const TextStyle(fontSize: 14.5, color: Sc.ink),
              decoration: const InputDecoration(
                isDense: true,
                border: InputBorder.none,
                contentPadding: EdgeInsets.symmetric(vertical: 13),
                // Searching by number matters as much as by name: an owner with
                // a missed call knows the number, not who it was.
                labelText: 'Search clients',
                floatingLabelBehavior: FloatingLabelBehavior.never,
                hintText: 'Name or number',
                hintStyle: TextStyle(fontSize: 14.5, color: Sc.slateFaint),
              ),
            ),
          ),
          if (controller.query.isNotEmpty)
            IconButton(tooltip: 'Clear search', onPressed: () {
              _search.clear(); controller.search('');
            }, icon: const Icon(Icons.close_rounded, size: 20, color: Sc.slate)),
        ],
      ),
    );
  }

  Widget _tagFilter(ClientsController controller) {
    const tags = ['new', 'vip', 'at_risk', 'lapsed'];

    return SizedBox(
      height: 48,
      child: ListView(
        scrollDirection: Axis.horizontal,
        children: [
          for (final tag in tags)
            Padding(
              padding: const EdgeInsets.only(right: 8),
              child: _FilterChip(
                tag: tag,
                active: controller.tag == tag,
                onTap: () => controller.filterByTag(tag),
              ),
            ),
        ],
      ),
    );
  }

  Widget _list(ClientsController controller, Widget header) {
    Widget? state;
    if (controller.loading && controller.clients.isEmpty) {
      state = const Padding(padding: EdgeInsets.symmetric(vertical: 60),
        child: Center(child: CircularProgressIndicator(color: Sc.teal)));
    } else if (controller.error != null && controller.clients.isEmpty) {
      state = _message(icon: Icons.cloud_off_rounded, title: controller.error!.message,
        body: 'Pull down to try again.');
    } else if (controller.clients.isEmpty) {
      final filtered = controller.query.isNotEmpty || controller.tag != null;
      state = _message(icon: filtered ? Icons.search_off_rounded : Icons.people_outline_rounded,
        title: filtered ? 'Nobody matches' : 'No clients yet',
        body: filtered ? 'Try a different name, number or tag.'
          : 'Profiles build themselves. The first time somebody books — over '
            'WhatsApp or at the desk — they appear here with their history, '
            'and nobody types anything.');
    }
    return RefreshIndicator(color: Sc.teal, onRefresh: controller.load,
      child: CustomScrollView(physics: const AlwaysScrollableScrollPhysics(), slivers: [
        SliverToBoxAdapter(child: header),
        if (state != null) SliverToBoxAdapter(child: state)
        else SliverList(delegate: SliverChildBuilderDelegate((context, index) {
          if (index < controller.clients.length) {
            return DecoratedBox(decoration: const BoxDecoration(
              border: Border(bottom: BorderSide(color: Sc.divider))),
              child: _ClientRowTile(row: controller.clients[index]));
          }
          if (controller.hasMore) {
            return TextButton(onPressed: controller.loading ? null : controller.loadMore,
              child: Text(controller.loading ? 'Loading…' : 'Load more clients'));
          }
          return controller.clients.length < controller.total
            ? const Padding(padding: EdgeInsets.all(16),
              child: Text('Search or choose a tag to narrow the results.'))
            : const SizedBox.shrink();
        }, childCount: controller.clients.length + 1)),
        const SliverToBoxAdapter(child: SizedBox(height: 110)),
      ]),
    );
  }

  /// The roomy layout: search and shortcuts are in the header (see
  /// [ClientsHeroHeader]); here, who is due back, then everyone as cards.
  Widget _premium(ClientsController controller) {
    const tags = ['vip', 'new', 'at_risk', 'lapsed'];
    final header = Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (_due.isNotEmpty) ...[
        Row(children: [
          const Expanded(child: Text('DUE BACK', style: TextStyle(fontSize: 11, letterSpacing: 1.6, color: Sc.slate))),
          TextButton(
            onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const FollowUpsScreen())),
            child: const Text('See all'),
          ),
        ]),
        SizedBox(height: 116, child: ListView.separated(
          scrollDirection: Axis.horizontal,
          clipBehavior: Clip.none,
          itemCount: _due.length.clamp(0, 8),
          separatorBuilder: (_, _) => const SizedBox(width: 10),
          itemBuilder: (_, i) => _DueCard(item: _due[i]),
        )),
        const SizedBox(height: 16),
      ],
      SizedBox(height: 40, child: ListView(scrollDirection: Axis.horizontal, children: [
        _tagPill('All', controller.tag == null, () { if (controller.tag != null) controller.filterByTag(controller.tag); }),
        for (final t in tags)
          _tagPill(tagStyle(t).label, controller.tag == t, () => controller.filterByTag(t)),
      ])),
      const SizedBox(height: 14),
    ]);
    Widget? state;
    if (controller.loading && controller.clients.isEmpty) {
      state = const Padding(padding: EdgeInsets.symmetric(vertical: 60),
        child: Center(child: CircularProgressIndicator(color: Sc.teal)));
    } else if (controller.error != null && controller.clients.isEmpty) {
      state = _message(icon: Icons.cloud_off_rounded, title: controller.error!.message, body: 'Pull down to try again.');
    } else if (controller.clients.isEmpty) {
      final filtered = controller.query.isNotEmpty || controller.tag != null;
      state = _message(icon: filtered ? Icons.search_off_rounded : Icons.people_outline_rounded,
        title: filtered ? 'Nobody matches' : 'No clients yet',
        body: filtered ? 'Try a different name, number or tag.'
          : 'Profiles build themselves. The first time somebody books, over '
            'WhatsApp or at the desk, they appear here with their history.');
    }
    return RefreshIndicator(color: Sc.teal, onRefresh: () => _refresh(controller),
      child: CustomScrollView(physics: const AlwaysScrollableScrollPhysics(), slivers: [
        SliverToBoxAdapter(child: header),
        if (state != null) SliverToBoxAdapter(child: state)
        else SliverList(delegate: SliverChildBuilderDelegate((context, index) {
          if (index < controller.clients.length) {
            return Padding(padding: const EdgeInsets.only(bottom: 9), child: _ClientCard(row: controller.clients[index]));
          }
          if (controller.hasMore) {
            return TextButton(onPressed: controller.loading ? null : controller.loadMore,
              child: Text(controller.loading ? 'Loading…' : 'Load more clients'));
          }
          return const SizedBox.shrink();
        }, childCount: controller.clients.length + 1)),
        const SliverToBoxAdapter(child: SizedBox(height: 110)),
      ]),
    );
  }

  Widget _tagPill(String label, bool on, VoidCallback onTap) => Padding(
    padding: const EdgeInsets.only(right: 8),
    child: Semantics(button: true, selected: on, child: Material(
      color: on ? Sc.teal900 : Colors.white,
      shape: StadiumBorder(side: BorderSide(color: on ? Sc.teal900 : const Color(0xFFE6E2D7))),
      child: InkWell(customBorder: const StadiumBorder(), onTap: onTap,
        child: Padding(padding: const EdgeInsets.symmetric(horizontal: 15),
          child: Center(child: Text(label, style: TextStyle(fontSize: 12.5,
            fontWeight: on ? FontWeight.w600 : FontWeight.w500, color: on ? Colors.white : Sc.inkMuted))))),
    )),
  );

  Widget _message({required IconData icon, required String title, required String body}) {
    return Padding(padding: const EdgeInsets.symmetric(vertical: 40),
      child: Column(children: [
        Icon(icon, size: 34, color: Sc.slate), const SizedBox(height: 14),
        Text(title, textAlign: TextAlign.center,
          style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: Sc.inkMuted)),
        const SizedBox(height: 7),
        Padding(padding: const EdgeInsets.symmetric(horizontal: 20),
          child: Text(body, textAlign: TextAlign.center,
            style: const TextStyle(fontSize: 13, color: Sc.slate, height: 1.55))),
      ]),
    );
  }

}

class _FilterChip extends StatelessWidget {
  const _FilterChip({required this.tag, required this.active, required this.onTap});

  final String tag;
  final bool active;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final style = tagStyle(tag);

    return Semantics(button: true, selected: active, child: Material(
      color: active ? style.fill : Sc.chipFill,
      borderRadius: BorderRadius.circular(9),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(9),
        child: Container(
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(9),
            border: Border.all(color: active ? style.text.withValues(alpha: 0.3) : Sc.chipFill),
          ),
          padding: const EdgeInsets.symmetric(horizontal: 13),
          child: Center(
            child: Text(
              style.label,
              style: TextStyle(
                fontSize: 12.5,
                fontWeight: active ? FontWeight.w600 : FontWeight.w500,
                color: active ? style.text : Sc.inkMuted,
              ),
            ),
          ),
        ),
      ),
    ));
  }
}

class _ClientRowTile extends StatelessWidget {
  const _ClientRowTile({required this.row});

  final ClientRow row;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: () => Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => ClientProfileScreen(
            clientId: row.clientId,
            fallbackName: row.displayName,
          ),
        ),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(vertical: 13),
        child: Row(
          children: [
            Container(
              width: 40,
              height: 40,
              decoration: const BoxDecoration(color: Sc.tealSoft, shape: BoxShape.circle),
              alignment: Alignment.center,
              child: Text(
                _initial(row.displayName),
                style: const TextStyle(
                  fontSize: 15,
                  fontWeight: FontWeight.w600,
                  color: Sc.teal900,
                ),
              ),
            ),
            const SizedBox(width: 13),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(row.displayName ?? row.phone ?? 'Unnamed',
                    style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: Sc.ink)),
                  if (row.tags.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 6),
                    child: Wrap(spacing: 6, runSpacing: 4,
                      children: [for (final tag in row.tags.take(2)) ClientTagChip(tag: tag, dense: true)])),
                  const SizedBox(height: 3),
                  Text(
                    '${row.totalVisits} ${row.totalVisits == 1 ? 'visit' : 'visits'}'
                    ' · last ${agoLabel(row.lastVisitAt)}',
                    style: const TextStyle(fontSize: 12.5, color: Sc.slate),
                  ),
                  const SizedBox(height: 4),
                  Text(money(row.lifetimeSpendMinor), style: const TextStyle(fontSize: 12.5,
                    fontWeight: FontWeight.w500, color: Sc.inkMuted)),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  static String _initial(String? name) {
    final trimmed = name?.trim() ?? '';
    return trimmed.isEmpty ? '?' : trimmed.characters.first.toUpperCase();
  }
}


Future<void> _whatsApp(BuildContext context, String phone) async {
  final ok = await launchUrl(Uri.parse('https://wa.me/${phone.replaceAll(RegExp(r'[^0-9]'), '')}'),
    mode: LaunchMode.externalApplication);
  if (!ok && context.mounted) {
    ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text("Couldn't open WhatsApp")));
  }
}

/// Someone due back, with the message one tap away.
class _DueCard extends StatelessWidget {
  const _DueCard({required this.item});
  final FollowUpListItem item;

  @override
  Widget build(BuildContext context) {
    final days = DateUtils.dateOnly(item.dueAt).difference(DateUtils.dateOnly(DateTime.now())).inDays;
    final when = days < 0 ? 'Due ${-days} ${days == -1 ? 'day' : 'days'} ago' : days == 0 ? 'Due today'
        : 'Due in $days ${days == 1 ? 'day' : 'days'}';
    final phone = item.clientPhone;
    return Container(
      width: 186,
      padding: const EdgeInsets.fromLTRB(13, 11, 13, 11),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(18),
        gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight,
          colors: [Color(0xFF1F5246), Sc.teal900]),
        boxShadow: const [BoxShadow(color: Color(0x40153D35), blurRadius: 20, offset: Offset(0, 10))],
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(when, style: TextStyle(fontSize: 10.5, color: days < 0 ? const Color(0xFFF3D592) : Sc.onTealMuted)),
        Text(item.clientName ?? phone ?? 'Client', maxLines: 1, overflow: TextOverflow.ellipsis,
          style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: Colors.white)),
        Text(item.serviceName, maxLines: 1, overflow: TextOverflow.ellipsis,
          style: const TextStyle(fontSize: 11, color: Sc.onTealMuted)),
        const Spacer(),
        SizedBox(width: double.infinity, height: 32, child: FilledButton.icon(
          onPressed: phone == null ? null : () => _whatsApp(context, phone),
          style: FilledButton.styleFrom(backgroundColor: Sc.yellow, foregroundColor: Sc.teal900,
            padding: EdgeInsets.zero, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10))),
          icon: const Icon(Icons.chat_rounded, size: 15),
          label: const Text('Message', style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600)),
        )),
      ]),
    );
  }
}

/// One client as a card: tag stripe, visits, spend, and WhatsApp.
class _ClientCard extends StatelessWidget {
  const _ClientCard({required this.row});
  final ClientRow row;

  @override
  Widget build(BuildContext context) {
    final accent = row.tags.isEmpty ? const Color(0xFFDCD8CC) : tagStyle(row.tags.first).text;
    final phone = row.phone;
    return Material(
      color: Colors.transparent,
      child: InkWell(
        borderRadius: BorderRadius.circular(18),
        onTap: () => Navigator.of(context).push(MaterialPageRoute<void>(
          builder: (_) => ClientProfileScreen(clientId: row.clientId, fallbackName: row.displayName))),
        child: Ink(
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(18),
            border: Border.all(color: const Color(0xFFEFECE3)),
            boxShadow: const [BoxShadow(color: Color(0x0F153D35), blurRadius: 20, offset: Offset(0, 8))],
          ),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(18),
            child: IntrinsicHeight(child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Container(width: 4, color: accent),
              Expanded(child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 11, 8, 11),
                child: Row(children: [
                  Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Wrap(spacing: 6, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
                      Text(row.displayName ?? phone ?? 'Unnamed',
                        style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: Sc.ink)),
                      for (final tag in row.tags.take(2)) ClientTagChip(tag: tag, dense: true),
                    ]),
                    const SizedBox(height: 3),
                    Text('${row.totalVisits} ${row.totalVisits == 1 ? 'visit' : 'visits'} · last ${agoLabel(row.lastVisitAt)}',
                      style: const TextStyle(fontSize: 11.5, color: Sc.slate)),
                  ])),
                  const SizedBox(width: 8),
                  Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, children: [
                    Text(money(row.lifetimeSpendMinor),
                      style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: Sc.ink)),
                    const Text('spent', style: TextStyle(fontSize: 10, color: Sc.slate)),
                  ]),
                  if (phone != null) IconButton(
                    tooltip: 'WhatsApp ${row.displayName ?? phone}',
                    onPressed: () => _whatsApp(context, phone),
                    style: IconButton.styleFrom(backgroundColor: const Color(0xFFEEF4F2),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12))),
                    icon: const Icon(Icons.chat_rounded, size: 18, color: Sc.teal),
                  ),
                ]),
              )),
            ])),
          ),
        ),
      ),
    );
  }
}

/// The Clients header on the forest hero: how many, the two client jobs, and
/// search, where it is always in reach.
class ClientsHeroHeader extends StatefulWidget {
  const ClientsHeroHeader({super.key});

  @override
  State<ClientsHeroHeader> createState() => _ClientsHeroHeaderState();
}

class _ClientsHeroHeaderState extends State<ClientsHeroHeader> {
  late final _search = TextEditingController(text: context.read<ClientsController>().query);

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final controller = context.watch<ClientsController>();
    Widget icon(IconData i, String tip, VoidCallback onTap) => Padding(
      padding: const EdgeInsets.only(left: 7),
      child: Material(
        color: Colors.white.withValues(alpha: 0.08),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12),
          side: BorderSide(color: Colors.white.withValues(alpha: 0.12))),
        child: InkWell(borderRadius: BorderRadius.circular(12), onTap: onTap,
          child: Tooltip(message: tip, child: SizedBox(width: 40, height: 40,
            child: Icon(i, size: 19, color: const Color(0xFFE6F2EF))))),
      ),
    );
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
      Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
        Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const Text('YOUR CLIENTS', style: TextStyle(fontSize: 11, letterSpacing: 2.2, color: Sc.onTealMuted)),
          Text.rich(TextSpan(children: [
            TextSpan(text: '${controller.total} ', style: const TextStyle(fontWeight: FontWeight.w600)),
            TextSpan(text: controller.total == 1 ? 'person' : 'people'),
          ]), style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w300, color: Colors.white,
            letterSpacing: -1, height: 1.15)),
        ])),
        icon(Icons.event_repeat_rounded, 'Follow-ups', () => Navigator.of(context).push(
          MaterialPageRoute<void>(builder: (_) => const FollowUpsScreen()))),
        icon(Icons.upload_file_outlined, 'Import', () async {
          await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const ClientImportScreen()));
          if (context.mounted) controller.load();
        }),
      ]),
      const SizedBox(height: 14),
      Container(
        height: 48,
        padding: const EdgeInsets.only(left: 14),
        decoration: BoxDecoration(
          color: Colors.white.withValues(alpha: 0.1),
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: Colors.white.withValues(alpha: 0.16)),
        ),
        child: Row(children: [
          const Icon(Icons.search_rounded, size: 19, color: Color(0xFFA9CEC6)),
          const SizedBox(width: 9),
          Expanded(child: TextField(
            controller: _search,
            onChanged: controller.search,
            cursorColor: Sc.yellow,
            style: const TextStyle(fontSize: 14, color: Colors.white),
            decoration: const InputDecoration(
              isDense: true, filled: false, border: InputBorder.none, enabledBorder: InputBorder.none,
              focusedBorder: InputBorder.none,
              labelText: 'Search clients',
              floatingLabelBehavior: FloatingLabelBehavior.never,
              labelStyle: TextStyle(fontSize: 14, color: Color(0xFFA9CEC6)),
              hintText: 'Name or number',
              hintStyle: TextStyle(fontSize: 14, color: Color(0xFFA9CEC6)),
            ),
          )),
          if (controller.query.isNotEmpty) IconButton(
            tooltip: 'Clear search',
            onPressed: () { _search.clear(); controller.search(''); },
            icon: const Icon(Icons.close_rounded, size: 19, color: Color(0xFFE6F2EF))),
        ]),
      ),
    ]);
  }
}
