import 'package:material_ui/material_ui.dart';

/// A soft glow painted behind the app shell.
///
/// Mirrors one `radial-gradient(...)` stop from the Canvas theme definitions:
/// a colour fading to transparent around [center], sized by [radius] as a
/// fraction of the shortest viewport edge.
class BackdropGlow {
  const BackdropGlow({
    required this.color,
    required this.center,
    required this.radius,
  });

  final Color color;
  final Alignment center;
  final double radius;
}

/// A colour theme ported from `src/themes/color-theme/definitions/`.
///
/// [stops] runs light ink (50) to deep surface (975), the same orientation the
/// React palettes use, so a palette can be copied across without re-deriving
/// values. Backdrops are expressed as data rather than CSS strings so the
/// painter can render them on any platform.
class FreeHandsPalette {
  const FreeHandsPalette({
    required this.id,
    required this.label,
    required this.brightness,
    required this.stops,
    required this.primary,
    required this.accent,
    required this.logo,
    required this.destructive,
    required this.backdrop,
  });

  final String id;
  final String label;
  final Brightness brightness;

  /// Grey scale keyed by the Canvas stop number (50, 100, ... 975).
  final Map<int, Color> stops;

  final Color primary;
  final Color accent;
  final Color logo;
  final Color destructive;
  final FreeHandsBackdrop backdrop;

  /// Reads a scale stop, falling back to the nearest defined one so a partial
  /// palette still paints.
  Color stop(int key) {
    final exact = stops[key];
    if (exact != null) return exact;
    final keys = stops.keys.toList()..sort();
    if (keys.isEmpty) return const Color(0xFF000000);
    var nearest = keys.first;
    for (final candidate in keys) {
      if ((candidate - key).abs() < (nearest - key).abs()) nearest = candidate;
    }
    return stops[nearest]!;
  }

  bool get isLight => brightness == Brightness.light;

  /// The ink used on top of [primary].
  Color get primaryForeground => isLight ? Colors.white : stop(975);
}

/// Painted background for a palette: base fill, corner glows, and an optional
/// grid or scanline overlay.
class FreeHandsBackdrop {
  const FreeHandsBackdrop({
    required this.base,
    this.glows = const [],
    this.grid,
    this.gridColor,
    this.scanlines = false,
    this.scanlineColor,
  });

  final Color base;
  final List<BackdropGlow> glows;

  /// Grid cell size in logical pixels; null hides the grid.
  final double? grid;
  final Color? gridColor;

  /// CRT-style horizontal lines, one every 4 logical pixels.
  final bool scanlines;
  final Color? scanlineColor;
}
