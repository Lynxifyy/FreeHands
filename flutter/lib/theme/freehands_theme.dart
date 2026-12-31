import 'package:material_ui/material_ui.dart';
import 'package:shadcn_ui/shadcn_ui.dart';

import 'freehands_palette.dart';

/// Builds the shadcn design-system theme for a palette.
///
/// Every surface token the app paints comes from here, so adding a palette
/// needs nothing else to change.
ShadThemeData shadThemeFor(FreeHandsPalette palette) {
  return ShadThemeData(
    brightness: palette.brightness,
    radius: const BorderRadius.all(Radius.circular(10)),
    colorScheme: ShadColorScheme(
      background: palette.stop(950),
      foreground: palette.stop(100),
      card: palette.stop(925),
      cardForeground: palette.stop(100),
      popover: palette.stop(925),
      popoverForeground: palette.stop(100),
      primary: palette.primary,
      primaryForeground: palette.primaryForeground,
      secondary: palette.stop(800),
      secondaryForeground: palette.stop(100),
      muted: palette.stop(900),
      mutedForeground: palette.stop(400),
      accent: palette.accent,
      accentForeground: palette.stop(975),
      destructive: palette.destructive,
      destructiveForeground: Colors.white,
      border: palette.stop(700),
      input: palette.stop(800),
      ring: palette.primary,
      selection: palette.primary.withValues(alpha: 0.3),
    ),
  );
}

/// Material theme for the widgets shadcn does not wrap (scaffold, text,
/// progress indicators) and for the animated theme transition.
ThemeData materialThemeFor(FreeHandsPalette palette) {
  final base = palette.isLight ? ThemeData.light() : ThemeData.dark();
  final scheme =
      ColorScheme.fromSeed(
        seedColor: palette.primary,
        brightness: palette.brightness,
      ).copyWith(
        surface: palette.stop(950),
        onSurface: palette.stop(100),
        primary: palette.primary,
        onPrimary: palette.primaryForeground,
        error: palette.destructive,
      );

  return base.copyWith(
    colorScheme: scheme,
    scaffoldBackgroundColor: palette.backdrop.base,
    textTheme: base.textTheme.apply(
      bodyColor: palette.stop(100),
      displayColor: palette.stop(50),
    ),
    progressIndicatorTheme: ProgressIndicatorThemeData(color: palette.primary),
    dividerTheme: DividerThemeData(color: palette.stop(800)),
  );
}
