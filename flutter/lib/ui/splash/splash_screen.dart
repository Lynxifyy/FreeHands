import 'dart:async';
import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../../theme/freehands_palette.dart';
import '../common/backdrop.dart';
import 'stacked_boxes_mark.dart';

/// Boot splash: the stacked-boxes mark assembles itself, a scan sweep passes
/// over it, and the wordmark settles before the shell takes over.
///
/// The whole sequence is one [AnimationController] so it stays frame-locked and
/// can be skipped by tapping.
class SplashScreen extends StatefulWidget {
  const SplashScreen({
    super.key,
    required this.palette,
    required this.onFinished,
    this.duration = const Duration(milliseconds: 2400),
  });

  final FreeHandsPalette palette;
  final VoidCallback onFinished;
  final Duration duration;

  @override
  State<SplashScreen> createState() => _SplashScreenState();
}

class _SplashScreenState extends State<SplashScreen>
    with TickerProviderStateMixin {
  late final AnimationController _controller;
  late final AnimationController _caret;
  late final Animation<double> _mark;
  late final Animation<double> _sweep;
  late final Animation<double> _wordmark;
  late final Animation<double> _fade;
  Timer? _handover;
  bool _finished = false;

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(vsync: this, duration: widget.duration);
    _caret = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 620),
    )..repeat(reverse: true);

    _mark = CurvedAnimation(
      parent: _controller,
      curve: const Interval(0.0, 0.62, curve: Curves.easeOutCubic),
    );
    _sweep = CurvedAnimation(
      parent: _controller,
      curve: const Interval(0.34, 0.94, curve: Curves.easeInOutCubic),
    );
    _wordmark = CurvedAnimation(
      parent: _controller,
      curve: const Interval(0.52, 0.88, curve: Curves.easeOutCubic),
    );
    _fade = Tween<double>(begin: 1, end: 0).animate(
      CurvedAnimation(
        parent: _controller,
        curve: const Interval(0.92, 1.0, curve: Curves.easeIn),
      ),
    );

    _controller.forward();
    _handover = Timer(
      widget.duration + const Duration(milliseconds: 120),
      _finish,
    );
  }

  void _finish() {
    if (_finished) return;
    _finished = true;
    _handover?.cancel();
    widget.onFinished();
  }

  @override
  void dispose() {
    _handover?.cancel();
    _controller.dispose();
    _caret.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final palette = widget.palette;

    return GestureDetector(
      onTap: _finish,
      behavior: HitTestBehavior.opaque,
      child: AnimatedBuilder(
        animation: _controller,
        builder: (context, _) {
          return Opacity(
            opacity: _fade.value,
            child: FreeHandsBackdropView(
              backdrop: palette.backdrop,
              child: Stack(
                alignment: Alignment.center,
                children: [
                  Positioned.fill(
                    child: CustomPaint(
                      painter: _DustFieldPainter(
                        t: _controller.value,
                        color: palette.primary,
                      ),
                    ),
                  ),
                  Positioned.fill(
                    child: CustomPaint(
                      painter: _ScanSweepPainter(
                        progress: _sweep.value,
                        color: palette.primary,
                      ),
                    ),
                  ),
                  Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      SizedBox(
                        width: 300,
                        height: 300,
                        child: Stack(
                          alignment: Alignment.center,
                          children: [
                            MarkHalo(
                              color: palette.primary,
                              pulse: _sweep.value,
                              size: 300,
                            ),
                            Transform.scale(
                              scale: 0.92 + 0.08 * _mark.value,
                              child: StackedBoxesMark(
                                progress: _mark.value,
                                color: palette.logo,
                                accent: palette.primary,
                                caretVisible: _caret.value > 0.45,
                                size: 215,
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 8),
                      Transform.translate(
                        offset: Offset(0, 12 * (1 - _wordmark.value)),
                        child: Opacity(
                          opacity: _wordmark.value.clamp(0.0, 1.0),
                          child: Column(
                            children: [
                              Text(
                                'FREEHANDS',
                                style: TextStyle(
                                  color: palette.stop(50),
                                  fontSize: 24,
                                  fontWeight: FontWeight.w600,
                                  letterSpacing: 16 - 8 * _wordmark.value,
                                  shadows: [
                                    Shadow(
                                      color: palette.primary.withValues(
                                        alpha: 0.55,
                                      ),
                                      blurRadius: 18,
                                    ),
                                  ],
                                ),
                              ),
                              const SizedBox(height: 6),
                              Text(
                                'your agents, hands free',
                                style: TextStyle(
                                  color: palette.stop(400),
                                  fontSize: 12,
                                  letterSpacing: 2.4,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}

/// Slow drifting motes: a handful of points rising with parallax so the frame
/// is never completely still.
class _DustFieldPainter extends CustomPainter {
  const _DustFieldPainter({required this.t, required this.color});

  final double t;
  final Color color;

  static const _count = 48;

  @override
  void paint(Canvas canvas, Size size) {
    final random = math.Random(7);
    for (var i = 0; i < _count; i++) {
      final x = random.nextDouble() * size.width;
      final speed = 0.4 + random.nextDouble() * 0.9;
      final drift = random.nextDouble() * math.pi * 2;
      final radius = 0.6 + random.nextDouble() * 1.6;
      final phase = (t * speed + random.nextDouble()) % 1.0;
      final y = size.height * (1.05 - phase);
      final sway = math.sin(phase * math.pi * 2 + drift) * 14;
      final alpha = (math.sin(phase * math.pi) * 0.5).clamp(0.0, 1.0);
      canvas.drawCircle(
        Offset(x + sway, y),
        radius,
        Paint()..color = color.withValues(alpha: 0.20 * alpha),
      );
    }
  }

  @override
  bool shouldRepaint(_DustFieldPainter oldDelegate) =>
      oldDelegate.t != t || oldDelegate.color != color;
}

/// A soft horizontal band that travels down the screen, like a CRT refresh.
class _ScanSweepPainter extends CustomPainter {
  const _ScanSweepPainter({required this.progress, required this.color});

  final double progress;
  final Color color;

  @override
  void paint(Canvas canvas, Size size) {
    if (progress <= 0) return;
    final bandHeight = size.height * 0.18;
    final top = progress * (size.height + bandHeight) - bandHeight;
    final rect = Rect.fromLTWH(0, top, size.width, bandHeight);
    final shader = LinearGradient(
      begin: Alignment.topCenter,
      end: Alignment.bottomCenter,
      colors: [
        color.withValues(alpha: 0),
        color.withValues(alpha: 0.10),
        color.withValues(alpha: 0),
      ],
    ).createShader(rect);
    canvas.drawRect(rect, Paint()..shader = shader);
  }

  @override
  bool shouldRepaint(_ScanSweepPainter oldDelegate) =>
      oldDelegate.progress != progress || oldDelegate.color != color;
}
