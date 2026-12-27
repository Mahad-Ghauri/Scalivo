import 'dart:math';
import 'dart:ui' show lerpDouble;

import 'package:flutter/material.dart';

import '../theme.dart';

/// The Scalivo logo: two matching halves, the customer's side and the
/// business's side, that make one S, then the name.
///
/// These are the outlines in the web's public/brand/scalivo-logo.svg, so the
/// app, the site and the launcher icons all show the same drawing. Units are
/// the logo's own: the S is 330 × 384 and the whole logo is 1566.7 × 384.
const _markSize = Size(330, 384);
const _logoSize = Size(1566.7, 384);

final _half = _outline('M168 0L330 0C330 104.9 222.9 92 171.6 184L0 184L0 168C0 75.2 75.2 0 168 0Z');
final _name = _outline(
  'M491.6 336.6Q477 335.5 463.4 330.5Q449.9 325.6 439.4 317Q428.9 308.3 423.2 296.3L464.5 278.6'
  'Q466.6 282 471.2 285.8Q475.8 289.7 482.3 292.4Q488.8 295.2 496.9 295.2Q503.5 295.2 509.4 293.5'
  'Q515.4 291.8 519.1 288Q522.9 284.3 522.9 278.4Q522.9 271.8 518.3 268.3Q513.7 264.8 507 263'
  'Q500.3 261.2 494.1 259.8Q476.5 256.5 461.2 248.8Q445.9 241.2 436.4 228.9Q426.9 216.7 426.9 199.7'
  'Q426.9 180.9 436.8 167.1Q446.8 153.4 462.8 146Q478.8 138.5 497.2 138.5Q519.5 138.5 538.2 147.8'
  'Q557 157.1 568.2 173.9L529.5 196.9Q527 192.8 522.7 189.2Q518.4 185.6 512.9 183.2'
  'Q507.4 180.7 501.3 180.3Q493.3 179.8 486.9 181.5Q480.4 183.2 476.6 187.3Q472.7 191.4 472.7 198.4'
  'Q472.7 205.1 478.2 208.3Q483.7 211.4 491.3 213.1Q498.9 214.8 505.4 216.8Q521.8 222.2 536.3 230.2'
  'Q550.8 238.3 559.7 250Q568.5 261.6 568.1 277.7Q568.1 296.1 557.1 309.9Q546.1 323.8 528.6 331'
  'Q511.1 338.2 491.6 336.6ZM709.1 275L753.1 298.9Q740.2 316.6 720.6 327.3Q701 338.1 677.9 338.1'
  'Q651.9 338.1 630.5 324.7Q609.1 311.3 596.4 288.8Q583.7 266.4 583.7 239.1Q583.7 218.4 591.1 200.4'
  'Q598.4 182.4 611.3 168.8Q624.2 155.1 641.3 147.4Q658.5 139.7 677.9 139.7Q701 139.7 720.6 150.4'
  'Q740.2 161.1 753.1 179.2L709.1 203Q702.9 196 694.7 192.3Q686.5 188.6 677.9 188.6'
  'Q665.1 188.6 654.9 195.7Q644.6 202.7 638.7 214.2Q632.7 225.7 632.7 239.1Q632.7 252.3 638.7 263.7'
  'Q644.7 275.2 654.9 282.1Q665.1 289.1 677.9 289.1Q686.8 289.1 694.9 285.3Q703 281.4 709.1 275Z'
  'M919 144.9L967.9 144.9L967.9 333.2L918.9 333.2L916.6 311.7Q909.1 323.5 897 330.8'
  'Q884.9 338.1 868.5 338.1Q847.5 338.1 829.3 330.2Q811 322.3 797.1 308.3Q783.2 294.4 775.4 276.1'
  'Q767.6 257.8 767.6 236.8Q767.6 216.7 775.1 199.1Q782.5 181.5 795.8 168.1Q809.1 154.8 826.6 147.2'
  'Q844.1 139.7 864.2 139.7Q882.2 139.7 896.5 147.5Q910.9 155.3 921.2 167.3ZM867.3 291'
  'Q881.1 291 891.9 284Q902.7 277 908.9 265.2Q915.1 253.4 915.1 239.1Q915.1 224.6 908.9 212.8'
  'Q902.7 201 891.8 194Q881 187.1 867.3 187.1Q853.5 187.1 842.3 194.1Q831 201 824.5 212.9'
  'Q817.9 224.7 817.9 239.1Q817.9 253.5 824.6 265.3Q831.3 277.1 842.6 284Q853.8 291 867.3 291Z'
  'M1004.3 333.2L1004.3 50.8L1053.2 50.8L1053.2 333.2L1004.3 333.2ZM1096.5 144.9L1145.4 144.9'
  'L1145.4 333.2L1096.5 333.2L1096.5 144.9ZM1302.9 333.2L1239.8 333.2L1171.2 144.8L1223.4 144.8'
  'L1271.4 276.9L1319.3 144.8L1371.5 144.8ZM1472.6 338.1Q1446.6 338.1 1425.2 324.7'
  'Q1403.9 311.3 1391.2 288.8Q1378.5 266.4 1378.5 239.1Q1378.5 218.4 1385.8 200.4'
  'Q1393.1 182.4 1406 168.8Q1418.9 155.1 1436.1 147.4Q1453.2 139.7 1472.6 139.7Q1498.6 139.7 1519.9 153'
  'Q1541.3 166.4 1554 189Q1566.7 211.6 1566.7 239.1Q1566.7 259.6 1559.4 277.5Q1552 295.3 1539.1 309'
  'Q1526.2 322.6 1509.2 330.4Q1492.2 338.1 1472.6 338.1ZM1472.6 289.1Q1485.4 289.1 1495.7 282.2'
  'Q1506 275.4 1511.8 263.9Q1517.8 252.5 1517.8 239.1Q1517.8 225.2 1511.6 213.7'
  'Q1505.5 202.2 1495.2 195.4Q1485 188.6 1472.6 188.6Q1459.9 188.6 1449.6 195.6Q1439.4 202.5 1433.4 214'
  'Q1427.4 225.5 1427.4 239.1Q1427.4 253.2 1433.6 264.5Q1439.8 275.8 1450.1 282.5'
  'Q1460.3 289.1 1472.6 289.1Z',
);
const _dot = Offset(1121, 97.1);
const _dotRadius = 25.1;

/// How the S turns over: quick through the middle, a touch too far, then still.
const logoTurn = Cubic(0.7, 0, 0.2, 1.12);

/// Reads an outline written with SVG's M, L, Q, C and Z.
Path _outline(String svg) {
  final path = Path();
  for (final step in RegExp('([MLQCZ])([^MLQCZ]*)').allMatches(svg)) {
    final n = [for (final v in step[2]!.split(' ')) if (v.isNotEmpty) double.parse(v)];
    switch (step[1]) {
      case 'M':
        path.moveTo(n[0], n[1]);
      case 'L':
        path.lineTo(n[0], n[1]);
      case 'Q':
        path.quadraticBezierTo(n[0], n[1], n[2], n[3]);
      case 'C':
        path.cubicTo(n[0], n[1], n[2], n[3], n[4], n[5]);
      case 'Z':
        path.close();
    }
  }
  return path;
}

/// The S. [apart] slides its two halves sideways, away from each other.
void _paintMark(Canvas canvas, Color color, {double apart = 0}) {
  canvas.drawPath(_half.shift(Offset(-apart, 0)), Paint()..color = color);
  // The lower half is the upper one turned around.
  canvas.save();
  canvas.translate(330 + apart, 384);
  canvas.rotate(pi);
  canvas.drawPath(_half, Paint()..color = Sc.yellow);
  canvas.restore();
}

/// The S on its own. [color] is its upper half: paper on forest, forest on paper.
class LogoMark extends StatelessWidget {
  const LogoMark({super.key, required this.height, this.color = Sc.paper});

  final double height;
  final Color color;

  @override
  Widget build(BuildContext context) => Semantics(
    label: 'Scalivo',
    image: true,
    child: CustomPaint(size: _markSize * (height / 384), painter: _LogoPainter(color)),
  );
}

/// The S with the name beside it, for forest backgrounds.
class ScalivoLogo extends StatelessWidget {
  const ScalivoLogo({super.key, required this.height});

  final double height;

  @override
  Widget build(BuildContext context) => Semantics(
    label: 'Scalivo',
    image: true,
    child: CustomPaint(size: _logoSize * (height / 384), painter: const _LogoPainter(Sc.paper, withName: true)),
  );
}

class _LogoPainter extends CustomPainter {
  const _LogoPainter(this.color, {this.withName = false});

  final Color color;
  final bool withName;

  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.height / 384);
    _paintMark(canvas, color);
    if (withName) {
      canvas.drawPath(_name, Paint()..color = color);
      canvas.drawCircle(_dot, _dotRadius, Paint()..color = color);
    }
  }

  @override
  bool shouldRepaint(_LogoPainter old) => old.color != color;
}

/// The S turning over while something loads. Each half turn swaps its two sides.
class LogoLoader extends StatefulWidget {
  const LogoLoader({super.key});

  @override
  State<LogoLoader> createState() => _LogoLoaderState();
}

class _LogoLoaderState extends State<LogoLoader> with SingleTickerProviderStateMixin {
  static final _twoHalfTurns = TweenSequence([
    for (final from in [0.0, 0.5]) ...[
      TweenSequenceItem(tween: Tween(begin: from, end: from + 0.5).chain(CurveTween(curve: logoTurn)), weight: 4),
      TweenSequenceItem(tween: ConstantTween(from + 0.5), weight: 1),
    ],
  ]);

  late final AnimationController _clock;

  @override
  void initState() {
    super.initState();
    _clock = AnimationController(vsync: this, duration: const Duration(milliseconds: 1700))..repeat();
  }

  @override
  void dispose() {
    _clock.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => MediaQuery.disableAnimationsOf(context)
      // A phone set to reduce motion keeps the plain ring.
      ? const CircularProgressIndicator(color: Sc.teal)
      : RotationTransition(
          turns: _clock.drive(_twoHalfTurns),
          child: const ExcludeSemantics(child: LogoMark(height: 38, color: Sc.teal900)),
        );
}

/// The logo coming together when the app opens. The halves slide in from the
/// sides and meet, the S turns over, then it moves aside and the name comes out
/// from behind it.
class LogoOpening extends StatelessWidget {
  const LogoOpening({super.key, required this.meet, required this.turn, required this.name});

  /// 0 to 1 as the halves come together.
  final Animation<double> meet;

  /// Half turns of the S. On an even number it is the right way up.
  final Animation<double> turn;

  /// 0 to 1 as the name comes out.
  final Animation<double> name;

  @override
  Widget build(BuildContext context) => Semantics(
    label: 'Scalivo',
    image: true,
    child: CustomPaint(
      size: _logoSize * (64 / 384),
      painter: _OpeningPainter(meet, turn, name, screenWidth: MediaQuery.sizeOf(context).width),
    ),
  );
}

class _OpeningPainter extends CustomPainter {
  _OpeningPainter(this.meet, this.turn, this.name, {required this.screenWidth})
    : super(repaint: Listenable.merge([meet, turn, name]));

  final Animation<double> meet, turn, name;
  final double screenWidth;

  /// How much larger the S is before it moves aside.
  static const _big = 1.95;

  // Starts a little late: the phone's launch screen takes a moment to go.
  static const _slideIn = Interval(0.3, 1, curve: Cubic(0.2, 1, 0.3, 1.03));
  static const _moveAside = Interval(0, 0.65, curve: Cubic(0.7, 0, 0.16, 1));
  static const _dropDot = Interval(0.6, 0.95, curve: Curves.bounceOut);

  @override
  void paint(Canvas canvas, Size size) {
    final unit = size.height / 384;
    canvas.scale(unit);
    final aside = _moveAside.transform(name.value);
    final scale = lerpDouble(_big, 1, aside)!;
    final x = lerpDouble(_logoSize.width / 2, 165, aside)!;
    final paper = Paint()..color = Sc.paper;

    // The name slides out from the right edge of the S and is hidden behind it until then.
    final edge = x + 165 * scale;
    canvas.save();
    canvas.clipRect(Rect.fromLTRB(edge, 0, double.maxFinite, 384));
    canvas.translate(edge - 330 - (1 - aside) * 1240, 0);
    canvas.drawPath(_name, paper);
    canvas.restore();
    final drop = _dropDot.transform(name.value);
    if (drop > 0) canvas.drawCircle(_dot.translate(edge - 330, -135 * (1 - drop)), _dotRadius, paper);

    // Far enough apart, at first, for both halves to be off the screen.
    final far = screenWidth / 2 / unit / _big + 165;
    canvas.translate(x, 192);
    canvas.scale(scale);
    canvas.rotate(turn.value * pi);
    canvas.translate(-165, -192);
    _paintMark(canvas, Sc.paper, apart: far * (1 - _slideIn.transform(meet.value)));
  }

  @override
  bool shouldRepaint(_OpeningPainter old) => old.screenWidth != screenWidth;
}
