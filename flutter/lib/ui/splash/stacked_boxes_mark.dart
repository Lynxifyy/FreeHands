import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:material_ui/material_ui.dart';

/// The stacked-boxes brand mark, drawn as an animation of itself.
///
/// Three isometric cubes stack up from the bottom, each stroke drawn along its
/// own path metrics so the mark assembles line by line (the same "thinking"
/// language the terminal splash uses), then a caret blinks underneath.
class StackedBoxesMark extends StatelessWidget {
  const StackedBoxesMark({
    super.key,
    required this.progress,
    required this.color,
    required this.accent,
    this.caretVisible = true,
    this.size = 160,
  });

  /// 0 → nothing drawn, 1 → fully assembled.
  final double progress;
  final Color color;
  final Color accent;
  final bool caretVisible;
  final double size;

  @override
  Widget build(BuildContext context) {
    return SizedBox(
      width: size,
      height: size,
      child: CustomPaint(
        painter: _MarkPainter(
          progress: progress,
          color: color,
          accent: accent,
          caretVisible: caretVisible,
        ),
      ),
    );
  }
}

class _MarkPainter extends CustomPainter {
  const _MarkPainter({
    required this.progress,
    required this.color,
    required this.accent,
    required this.caretVisible,
  });

  final double progress;
  final Color color;
  final Color accent;
  final bool caretVisible;

  /// One cube as three closed faces, in the unit box of the canvas.
  List<Path> _cube(
    Offset center,
    double halfWidth,
    double depth,
    double height,
  ) {
    final top = center.translate(0, -depth);
    final right = center.translate(halfWidth, 0);
    final bottom = center.translate(0, depth);
    final left = center.translate(-halfWidth, 0);

    final topFace = Path()
      ..moveTo(top.dx, top.dy)
      ..lineTo(right.dx, right.dy)
      ..lineTo(bottom.dx, bottom.dy)
      ..lineTo(left.dx, left.dy)
      ..close();

    final leftFace = Path()
      ..moveTo(left.dx, left.dy)
      ..lineTo(bottom.dx, bottom.dy)
      ..lineTo(bottom.dx, bottom.dy + height)
      ..lineTo(left.dx, left.dy + height)
      ..close();

    final rightFace = Path()
      ..moveTo(right.dx, right.dy)
      ..lineTo(bottom.dx, bottom.dy)
      ..lineTo(bottom.dx, bottom.dy + height)
      ..lineTo(right.dx, right.dy + height)
      ..close();

    return [topFace, leftFace, rightFace];
  }

  void _drawPartial(Canvas canvas, Path path, double t, Paint paint) {
    if (t <= 0) return;
    if (t >= 1) {
      canvas.drawPath(path, paint);
      return;
    }
    for (final metric in path.computeMetrics()) {
      canvas.drawPath(metric.extractPath(0, metric.length * t), paint);
    }
  }

  @override
  void paint(Canvas canvas, Size size) {
    final scale = size.width / 160;
    final stroke = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2.4 * scale
      ..strokeJoin = StrokeJoin.round
      ..strokeCap = StrokeCap.round
      ..color = color;
    final glow = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 7 * scale
      ..strokeJoin = StrokeJoin.round
      ..color = accent.withValues(alpha: 0.16)
      ..maskFilter = ui.MaskFilter.blur(ui.BlurStyle.normal, 5 * scale);

    final center = Offset(size.width / 2, size.height * 0.46);
    final halfWidth = 40 * scale;
    final depth = 22 * scale;
    final height = 20 * scale;
    final step = 26 * scale;

    // Bottom cube first: the stack assembles upward.
    final cubes = [
      center.translate(0, step),
      center,
      center.translate(0, -step),
    ];

    for (var i = 0; i < cubes.length; i++) {
      // Each cube owns a slice of the timeline, overlapping slightly so the
      // stack reads as one gesture rather than three separate draws.
      final start = i * 0.24;
      final local = ((progress - start) / 0.52).clamp(0.0, 1.0);
      if (local <= 0) continue;
      for (final face in _cube(cubes[i], halfWidth, depth, height)) {
        _drawPartial(canvas, face, local, glow);
        _drawPartial(canvas, face, local, stroke);
      }
    }

    // Terminal lines under the stack, wiping left to right.
    final lineStart = 0.55;
    final lineT = ((progress - lineStart) / 0.35).clamp(0.0, 1.0);
    if (lineT > 0) {
      final widths = [54.0, 38.0, 46.0];
      for (var i = 0; i < widths.length; i++) {
        final y = size.height * 0.80 + i * 9 * scale;
        final full = widths[i] * scale;
        final w = full * ((lineT - i * 0.18) / 0.7).clamp(0.0, 1.0);
        if (w <= 0) continue;
        canvas.drawLine(
          Offset(size.width / 2 - full / 2, y),
          Offset(size.width / 2 - full / 2 + w, y),
          Paint()
            ..strokeWidth = 2 * scale
            ..strokeCap = StrokeCap.round
            ..color = color.withValues(alpha: 0.55),
        );
      }
    }

    if (caretVisible && lineT > 0.5) {
      final caretHeight = 10 * scale;
      final y = size.height * 0.80 + 2 * 9 * scale - caretHeight;
      canvas.drawRect(
        Rect.fromLTWH(size.width / 2 + 26 * scale, y, 6 * scale, caretHeight),
        Paint()..color = accent,
      );
    }
  }

  @override
  bool shouldRepaint(_MarkPainter oldDelegate) =>
      oldDelegate.progress != progress ||
      oldDelegate.caretVisible != caretVisible ||
      oldDelegate.color != color ||
      oldDelegate.accent != accent;
}

/// Convenience for static usage (icons, headers) where no animation runs.
class StackedBoxesGlyph extends StatelessWidget {
  const StackedBoxesGlyph({
    super.key,
    required this.color,
    required this.accent,
    this.size = 40,
  });

  final Color color;
  final Color accent;
  final double size;

  @override
  Widget build(BuildContext context) {
    return StackedBoxesMark(
      progress: 1,
      color: color,
      accent: accent,
      size: size,
      caretVisible: false,
    );
  }
}

/// Soft pulsing halo behind the mark, used by the splash.
class MarkHalo extends StatelessWidget {
  const MarkHalo({
    super.key,
    required this.color,
    required this.pulse,
    required this.size,
  });

  final Color color;
  final double pulse;
  final double size;

  @override
  Widget build(BuildContext context) {
    return IgnorePointer(
      child: Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          gradient: RadialGradient(
            colors: [
              color.withValues(alpha: 0.20 + 0.14 * math.sin(pulse * math.pi)),
              color.withValues(alpha: 0),
            ],
          ),
        ),
      ),
    );
  }
}
