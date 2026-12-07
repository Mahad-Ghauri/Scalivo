import 'dart:math' as math;

import 'package:flutter/material.dart';

import '../theme.dart';
import 'world_map.dart';

/// One review on the globe. Illustrative: the welcome screen shows these
/// before anyone has signed in.
class GlobeReview {
  const GlobeReview(this.name, this.service, this.city, this.lat, this.lng, this.quote, this.tone,
      {this.stars = 5, this.photo});
  final String name, service, city, quote;

  /// A face for the pin; initials are shown when it is missing or fails to load.
  final String? photo;
  final double lat, lng;
  final Color tone;
  final int stars;

  String get initials => name.split(' ').map((w) => w[0]).take(2).join();
}

/// Placeholder faces (stock photos from randomuser.me, bundled in
/// assets/images/reviewers) while the app is in testing. **Set this to false before
/// launch**: the photos are strangers, and a stranger's face under a real
/// customer's name is a misrepresentation. With it off, pins show initials.
const showPlaceholderPhotos = true;

String? _face(String gender, int n) =>
    showPlaceholderPhotos ? 'assets/images/reviewers/$gender-$n.jpg' : null;

final sampleReviews = [
  GlobeReview('Hamza K.', 'Personal training', 'Islamabad', 33.68, 73.05,
      'They sent my slot and the trainer’s name. I walked in and they were ready.', const Color(0xFF4FA88F), photo: _face('men', 32)),
  GlobeReview('Ayesha R.', 'Hydrafacial', 'Multan', 30.16, 71.52,
      'Booked on WhatsApp at midnight and it was confirmed in seconds.', const Color(0xFFE7B74D), photo: _face('women', 44)),
  GlobeReview('Hira A.', 'Laser session', 'Karachi', 24.86, 67.01,
      'Liza was on time and the whole visit felt well organised.', const Color(0xFFD98BB8), photo: _face('women', 65)),
  GlobeReview('Imran S.', 'Skin consult', 'Lahore', 31.55, 74.34,
      'Found a clinic near me and booked in under a minute.', const Color(0xFF8FA8E0), stars: 4, photo: _face('men', 45)),
  GlobeReview('Fatima K.', 'Bridal makeup', 'Faisalabad', 31.42, 73.08,
      'Every detail for my wedding day was tracked. Zero stress.', const Color(0xFFD98B6A), photo: _face('women', 26)),
  GlobeReview('Usman T.', 'Haircut', 'Peshawar', 34.01, 71.58,
      'The reminder the night before saved me. Never missing a slot again.', const Color(0xFF9CCB7A), photo: _face('men', 52)),
  GlobeReview('Sana M.', 'Gel nails', 'Sialkot', 32.49, 74.53,
      'Rebooked from the reminder link with one tap.', const Color(0xFFE7B74D), photo: _face('women', 79)),
  GlobeReview('Saad M.', 'Beard trim', 'Quetta', 30.18, 66.98,
      'Clean, quick, and I got my favourite barber.', const Color(0xFF4FA88F), photo: _face('men', 22)),
  GlobeReview('Mariam J.', 'Hair colour', 'Rawalpindi', 33.6, 73.04,
      'The salon remembered my shade from last time. Felt really looked after.', const Color(0xFFC79BD6), photo: _face('women', 12)),
  GlobeReview('Danish H.', 'Physiotherapy', 'Gujranwala', 32.19, 74.19,
      'No more calling three times to confirm. The WhatsApp message just comes.', const Color(0xFF8FA8E0), photo: _face('men', 67)),
  GlobeReview('Zainab F.', 'Dental cleaning', 'Hyderabad', 25.4, 68.37,
      'Got a reminder, a map pin and the doctor’s name. Couldn’t be easier.', const Color(0xFFD98BB8), photo: _face('women', 33)),
  GlobeReview('Bilal A.', 'Massage', 'Bahawalpur', 29.4, 71.68,
      'Picked my therapist and time in the chat. Worth every rupee.', const Color(0xFF9CCB7A), stars: 4, photo: _face('men', 76)),
];

typedef _V3 = (double, double, double);

_V3 _toCartesian(double lat, double lng) {
  final la = lat * math.pi / 180, lo = lng * math.pi / 180 - math.pi, c = math.cos(la);
  return (-c * math.cos(lo), math.sin(la), c * math.sin(lo));
}

/// Screen x, y in -1..1 (y up) and depth (> 0 faces the viewer); the same
/// projection as the website's globe.
(double, double, double) _project(_V3 p, double phi, double theta) {
  final (x, y, z) = p;
  final cp = math.cos(phi), sp = math.sin(phi), ct = math.cos(theta), st = math.sin(theta);
  return (cp * x + sp * z, sp * st * x + ct * y - cp * st * z, -sp * ct * x + st * y + cp * ct * z);
}

double _facing(double lng) => 3 * math.pi / 2 - lng * math.pi / 180;

/// Dots on land, spread evenly over the sphere; worked out once.
final List<_V3> _landDots = () {
  const n = 5200;
  final out = <_V3>[];
  for (var i = 0; i < n; i++) {
    final y = 1 - i / (n - 1) * 2, t = i * 2.399963;
    final lat = math.asin(y) * 180 / math.pi;
    final lng = ((t % (2 * math.pi)) * 180 / math.pi) - 180;
    if (isLand(lat, lng)) out.add(_toCartesian(lat, lng));
  }
  return out;
}();

/// A slowly turning globe with reviewers pinned on their cities, the current
/// one tied by a line to its review. Plays through the reviews once and then
/// rests, so it is not a battery drain; drag to turn it, tap a face to read it.
class ReviewGlobe extends StatefulWidget {
  ReviewGlobe({super.key, List<GlobeReview>? reviews, this.height = 236}) : reviews = reviews ?? sampleReviews;
  final List<GlobeReview> reviews;
  final double height;

  @override
  State<ReviewGlobe> createState() => _ReviewGlobeState();
}

class _ReviewGlobeState extends State<ReviewGlobe> with SingleTickerProviderStateMixin {
  static const _perReview = Duration(milliseconds: 4500);
  static const _theta = 0.42;
  late final AnimationController _c;
  late final List<(double, double)> _spots; // pin lat/lng, fanned out so faces from one region don't stack
  double _drag = 0;

  int get _n => widget.reviews.length;

  @override
  void initState() {
    super.initState();
    const golden = 2.399963;
    _spots = [
      for (var i = 0; i < _n; i++)
        (widget.reviews[i].lat + 11 * math.sqrt(i + .5) * math.sin(i * golden),
         widget.reviews[i].lng + 13 * math.sqrt(i + .5) * math.cos(i * golden)),
    ];
    _c = AnimationController(vsync: this, duration: _perReview * _n)..addListener(() => setState(() {}));
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!MediaQuery.disableAnimationsOf(context) && !_c.isAnimating && _c.value == 0) _c.forward();
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  int get _index => math.min(_n - 1, (_c.value * _n).floor());

  void _select(int i) {
    _drag = 0;
    final from = i / _n + 0.0001;
    MediaQuery.disableAnimationsOf(context) ? setState(() => _c.value = from) : _c.forward(from: from);
  }

  double get _phi {
    final slot = _c.value * _n, i = _index, f = (slot - i).clamp(0.0, 1.0);
    final to = _facing(_spots[i].$2) - 0.45;
    if (i == 0 && _c.value == 0) return to + _drag;
    final prev = _facing(_spots[(i - 1 + _n) % _n].$2) - 0.45;
    final e = Curves.easeInOutCubic.transform((f * 4).clamp(0.0, 1.0));
    return prev + (to - prev) * e + f * 0.18 + _drag;
  }

  @override
  Widget build(BuildContext context) {
    final r = widget.reviews[_index];
    return Semantics(
      label: 'Customer reviews from across Pakistan. ${r.name}, ${r.city}: ${r.quote}',
      excludeSemantics: true,
      child: SizedBox(
        height: widget.height,
        child: LayoutBuilder(builder: (context, box) {
          final w = box.maxWidth, d = math.min(widget.height - 6, w * 0.66), radius = d / 2;
          final centre = Offset(d / 2 - 14, widget.height / 2);
          final phi = _phi;
          final cardLeft = w * 0.46, cardTop = 26.0;
          Offset? anchor;
          final pins = <Widget>[];
          final order = List.generate(_n, (i) => i);
          final proj = [for (final s in _spots) _project(_toCartesian(s.$1, s.$2), phi, _theta)];
          order.sort((a, b) => a == _index ? 1 : b == _index ? -1 : proj[a].$3.compareTo(proj[b].$3));
          for (final i in order) {
            final (x, y, z) = proj[i];
            if (z <= 0.02) continue;
            final on = i == _index, size = 30.0 * (0.72 + z * 0.3) * (on ? 1.3 : 1);
            final at = centre + Offset(x * radius, -y * radius);
            if (on) anchor = at;
            pins.add(Positioned(
              left: at.dx - size / 2, top: at.dy - size / 2,
              child: GestureDetector(
                onTap: () => _select(i),
                child: Opacity(
                  opacity: (0.4 + z * 0.9).clamp(0.0, 1.0),
                  child: Container(
                    width: size, height: size, alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: widget.reviews[i].tone, shape: BoxShape.circle,
                      border: Border.all(color: on ? Sc.yellow : Colors.white.withValues(alpha: 0.75), width: on ? 2.5 : 1.5),
                      boxShadow: const [BoxShadow(color: Color(0x55000000), blurRadius: 8, offset: Offset(0, 3))],
                    ),
                    clipBehavior: Clip.antiAlias,
                    child: _Face(widget.reviews[i], size),
                  ),
                ),
              ),
            ));
          }
          final end = Offset(cardLeft, cardTop + 62);
          return GestureDetector(
            onHorizontalDragUpdate: (e) => setState(() => _drag += e.delta.dx * 0.01),
            child: Stack(clipBehavior: Clip.none, children: [
              Positioned.fill(child: CustomPaint(painter: _GlobePainter(centre, radius, phi, _theta))),
              ...pins,
              Positioned.fill(child: IgnorePointer(child: CustomPaint(painter: _LinkPainter(anchor, end)))),
              Positioned(left: cardLeft, right: 0, top: cardTop, child: _ReviewCard(
                review: r, index: _index, count: _n,
                onPrev: () => _select((_index - 1 + _n) % _n), onNext: () => _select((_index + 1) % _n),
              )),
            ]),
          );
        }),
      ),
    );
  }
}

class _ReviewCard extends StatelessWidget {
  const _ReviewCard({required this.review, required this.index, required this.count, required this.onPrev, required this.onNext});
  final GlobeReview review;
  final int index, count;
  final VoidCallback onPrev, onNext;

  @override
  Widget build(BuildContext context) {
    Widget arrow(IconData icon, VoidCallback onTap) => InkResponse(onTap: onTap, radius: 16,
      child: Padding(padding: const EdgeInsets.all(2), child: Icon(icon, size: 18, color: Sc.ink)));
    return Container(
      padding: const EdgeInsets.fromLTRB(13, 10, 8, 12),
      decoration: BoxDecoration(
        color: Colors.white, borderRadius: BorderRadius.circular(16),
        boxShadow: const [BoxShadow(color: Color(0x40000000), blurRadius: 30, offset: Offset(0, 14))],
      ),
      child: AnimatedSwitcher(
        duration: const Duration(milliseconds: 260),
        child: Column(key: ValueKey(index), crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            for (var k = 0; k < 5; k++)
              Icon(Icons.star_rounded, size: 14, color: k < review.stars ? Sc.yellow : const Color(0xFFDDD9CC)),
            const Spacer(),
            arrow(Icons.chevron_left_rounded, onPrev),
            Text('${index + 1}/$count', style: const TextStyle(fontSize: 11, color: Sc.slate)),
            arrow(Icons.chevron_right_rounded, onNext),
          ]),
          const SizedBox(height: 4),
          Padding(
            padding: const EdgeInsets.only(right: 5),
            child: Text('“${review.quote}”', maxLines: 4, overflow: TextOverflow.ellipsis,
              style: const TextStyle(fontSize: 12.5, height: 1.38, color: Sc.ink)),
          ),
          const SizedBox(height: 8),
          Row(children: [
            Container(
              width: 28, height: 28, clipBehavior: Clip.antiAlias,
              decoration: BoxDecoration(color: review.tone, shape: BoxShape.circle,
                border: Border.all(color: review.tone, width: 1.5)),
              child: _Face(review, 28),
            ),
            const SizedBox(width: 8),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(review.name, style: const TextStyle(fontSize: 12.5, fontWeight: FontWeight.w600, color: Sc.ink)),
              Text('${review.service} · ${review.city}', maxLines: 1, overflow: TextOverflow.ellipsis,
                style: const TextStyle(fontSize: 11, color: Sc.slate)),
            ])),
          ]),
        ]),
      ),
    );
  }
}

/// The reviewer's photo, or their initials while it loads or if it fails.
class _Face extends StatelessWidget {
  const _Face(this.review, this.size);
  final GlobeReview review;
  final double size;

  @override
  Widget build(BuildContext context) {
    final initials = Center(child: Text(review.initials,
      style: TextStyle(color: Colors.white, fontSize: size * 0.34, fontWeight: FontWeight.w600)));
    final photo = review.photo;
    if (photo == null) return initials;
    return Image.asset(photo, width: size, height: size, fit: BoxFit.cover,
      errorBuilder: (_, _, _) => initials);
  }
}

class _GlobePainter extends CustomPainter {
  _GlobePainter(this.centre, this.radius, this.phi, this.theta);
  final Offset centre;
  final double radius, phi, theta;

  @override
  void paint(Canvas canvas, Size size) {
    canvas.drawCircle(centre, radius * 1.18, Paint()
      ..shader = RadialGradient(colors: [const Color(0x3355B3A0), const Color(0x0055B3A0)], stops: const [0.75, 1])
          .createShader(Rect.fromCircle(center: centre, radius: radius * 1.18)));
    canvas.drawCircle(centre, radius, Paint()
      ..shader = RadialGradient(center: const Alignment(-0.35, -0.45), colors: const [Color(0xFF2C6658), Color(0xFF102C26)])
          .createShader(Rect.fromCircle(center: centre, radius: radius)));
    final dot = Paint();
    for (final p in _landDots) {
      final (x, y, z) = _project(p, phi, theta);
      if (z <= 0) continue;
      dot.color = Color.fromRGBO(214, 240, 233, 0.15 + z * 0.7);
      canvas.drawCircle(centre + Offset(x * radius, -y * radius), 0.7 + z * 0.55, dot);
    }
    canvas.drawCircle(centre, radius, Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1
      ..color = const Color(0x40D6F0E9));
  }

  @override
  bool shouldRepaint(_GlobePainter old) => old.phi != phi || old.radius != radius || old.centre != centre;
}

/// The thin line from the current face to the card, a dot at each end.
class _LinkPainter extends CustomPainter {
  _LinkPainter(this.from, this.to);
  final Offset? from;
  final Offset to;

  @override
  void paint(Canvas canvas, Size size) {
    final a = from;
    if (a == null) return;
    final line = Paint()..color = const Color(0xCCE7B74D)..strokeWidth = 1.2;
    canvas.drawLine(a, to, line);
    canvas.drawCircle(a, 2.5, Paint()..color = Sc.yellow);
    canvas.drawCircle(to, 4, Paint()..color = Sc.teal900);
    canvas.drawCircle(to, 4, line..style = PaintingStyle.stroke);
  }

  @override
  bool shouldRepaint(_LinkPainter old) => old.from != from || old.to != to;
}
