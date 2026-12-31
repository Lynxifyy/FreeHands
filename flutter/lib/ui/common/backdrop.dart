import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../../theme/freehands_palette.dart';

/// Paints a palette backdrop: base fill, corner glows, and the optional grid or
/// scanline overlay, then lays [child] on top.
class FreeHandsBackdropView extends StatelessWidget {
  const FreeHandsBackdropView({
    super.key,
    required this.backdrop,
    required this.child,
  });

  final FreeHandsBackdrop backdrop;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Stack(
      fit: StackFit.expand,
      children: [
        ColoredBox(color: backdrop.base),
        RepaintBoundary(
          child: CustomPaint(painter: _BackdropPainter(backdrop)),
        ),
        child,
      ],
    );
  }
}

class _BackdropPainter extends CustomPainter {
  const _BackdropPainter(this.backdrop);

  final FreeHandsBackdrop backdrop;

  @override
  void paint(Canvas canvas, Size size) {
    final shortest = math.min(size.width, size.height);

    for (final glow in backdrop.glows) {
      final center = Offset(
        (glow.center.x + 1) / 2 * size.width,
        (glow.center.y + 1) / 2 * size.height,
      );
      final radius = shortest * glow.radius;
      final shader = RadialGradient(
        colors: [glow.color, glow.color.withValues(alpha: 0)],
      ).createShader(Rect.fromCircle(center: center, radius: radius));
      canvas.drawCircle(center, radius, Paint()..shader = shader);
    }

    final grid = backdrop.grid;
    if (grid != null) {
      final paint = Paint()
        ..color = backdrop.gridColor ?? const Color(0x14FFFFFF)
        ..strokeWidth = 1;
      for (var x = 0.0; x <= size.width; x += grid) {
        canvas.drawLine(Offset(x, 0), Offset(x, size.height), paint);
      }
      for (var y = 0.0; y <= size.height; y += grid) {
        canvas.drawLine(Offset(0, y), Offset(size.width, y), paint);
      }
    }

    if (backdrop.scanlines) {
      final paint = Paint()
        ..color = backdrop.scanlineColor ?? const Color(0x14FFFFFF)
        ..strokeWidth = 1;
      for (var y = 0.0; y <= size.height; y += 4) {
        canvas.drawLine(Offset(0, y), Offset(size.width, y), paint);
      }
    }
  }

  @override
  bool shouldRepaint(_BackdropPainter oldDelegate) =>
      oldDelegate.backdrop != backdrop;
}
