import 'package:flutter/material.dart';

import '../theme.dart';

/// A titled group of rows, used by every hub tab so they read the same way.
class NavSection extends StatelessWidget {
  const NavSection({super.key, required this.title, required this.children, this.caption});

  final String title;
  final String? caption;
  final List<Widget> children;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Semantics(
          header: true,
          child: Text(title, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700, color: Sc.ink)),
        ),
        if (caption != null) ...[
          const SizedBox(height: 3),
          Text(caption!, style: const TextStyle(fontSize: 12.5, color: Sc.slate)),
        ],
        const SizedBox(height: 10),
        Container(
          decoration: const BoxDecoration(border: Border(top: BorderSide(color: Sc.divider))),
          padding: const EdgeInsets.symmetric(vertical: 6),
          child: Column(
            children: [
              for (var i = 0; i < children.length; i++) ...[
                if (i > 0) const Divider(height: 1, color: Sc.divider),
                children[i],
              ],
            ],
          ),
        ),
      ],
    );
  }
}

/// One destination: icon, label, a line saying what is behind it, and a chevron.
/// At least 56 tall so it is an easy thumb target, whatever the text size.
class NavRow extends StatelessWidget {
  const NavRow({
    super.key,
    required this.icon,
    required this.label,
    required this.detail,
    required this.onTap,
    this.trailing,
  });

  final IconData icon;
  final String label;
  final String detail;
  final VoidCallback onTap;

  /// Shown before the chevron, e.g. a Pro badge.
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(10),
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 56),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 10),
            child: Row(
              children: [
                Container(
                  width: 36,
                  height: 36,
                  decoration: BoxDecoration(color: Sc.tealSoft, borderRadius: BorderRadius.circular(9)),
                  alignment: Alignment.center,
                  child: Icon(icon, size: 19, color: Sc.teal),
                ),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(label, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: Sc.ink)),
                      const SizedBox(height: 2),
                      Text(detail, style: const TextStyle(fontSize: 12.5, color: Sc.slate)),
                    ],
                  ),
                ),
                if (trailing != null) ...[const SizedBox(width: 8), trailing!],
                const SizedBox(width: 4),
                const Icon(Icons.chevron_right_rounded, size: 22, color: Sc.slateLight),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
