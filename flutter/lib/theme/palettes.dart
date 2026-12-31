import 'package:material_ui/material_ui.dart';

import 'freehands_palette.dart';

FreeHandsPalette _dark({
  required String id,
  required String label,
  required List<Color> scale,
  required Color primary,
  required Color accent,
  required Color logo,
  required List<BackdropGlow> glows,
  double? grid,
  bool scanlines = false,
}) {
  const keys = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 925, 950, 975];
  final stops = <int, Color>{
    for (var i = 0; i < keys.length; i++) keys[i]: scale[i],
  };
  return FreeHandsPalette(
    id: id,
    label: label,
    brightness: Brightness.dark,
    stops: stops,
    primary: primary,
    accent: accent,
    logo: logo,
    destructive: const Color(0xFFFF8A80),
    backdrop: FreeHandsBackdrop(
      base: scale.last,
      glows: glows,
      grid: grid,
      gridColor: logo.withValues(alpha: 0.05),
      scanlines: scanlines,
      scanlineColor: logo.withValues(alpha: 0.05),
    ),
  );
}

/// The theme registry, ported from `src/themes/color-theme/definitions/`.
///
/// Order matches the React settings menu so a user switching between the two
/// apps finds their theme in the same place.
final List<FreeHandsPalette> freeHandsPalettes = [
  _dark(
    id: 'openhands-neutral',
    label: 'OpenHands-Neutral',
    scale: const [
      Color(0xFFF7F7F7),
      Color(0xFFECECEC),
      Color(0xFFDCDCDC),
      Color(0xFFBEBEBE),
      Color(0xFF979797),
      Color(0xFF737373),
      Color(0xFF565656),
      Color(0xFF404040),
      Color(0xFF313131),
      Color(0xFF202020),
      Color(0xFF1C1C1C),
      Color(0xFF181818),
      Color(0xFF101010),
    ],
    primary: const Color(0xFF60A5FA),
    accent: const Color(0xFF818CF8),
    logo: const Color(0xFF9CA3AF),
    glows: const [
      BackdropGlow(
        color: Color(0x4760A5FA),
        center: Alignment(-0.8, -1.2),
        radius: 1.1,
      ),
      BackdropGlow(
        color: Color(0x3338BDF8),
        center: Alignment(1.0, -0.8),
        radius: 0.9,
      ),
      BackdropGlow(
        color: Color(0x29818CF8),
        center: Alignment(0.0, 1.4),
        radius: 0.85,
      ),
    ],
  ),
  _dark(
    id: 'openhands-deepsea',
    label: 'OpenHands-DeepSea',
    scale: const [
      Color(0xFFF7F9FC),
      Color(0xFFEEF2F7),
      Color(0xFFDCE3EE),
      Color(0xFFC3CDDC),
      Color(0xFFA3B0C4),
      Color(0xFF7E8A9E),
      Color(0xFF626D82),
      Color(0xFF4B5468),
      Color(0xFF383F50),
      Color(0xFF2C313F),
      Color(0xFF21252F),
      Color(0xFF0B0E14),
      Color(0xFF05070A),
    ],
    primary: const Color(0xFF60A5FA),
    accent: const Color(0xFF38BDF8),
    logo: const Color(0xFF818CF8),
    glows: const [
      BackdropGlow(
        color: Color(0x4D60A5FA),
        center: Alignment(-0.75, -1.2),
        radius: 1.15,
      ),
      BackdropGlow(
        color: Color(0x3838BDF8),
        center: Alignment(1.05, -0.85),
        radius: 0.95,
      ),
      BackdropGlow(
        color: Color(0x29818CF8),
        center: Alignment(0.05, 1.45),
        radius: 0.85,
      ),
    ],
  ),
  _dark(
    id: 'freehands-aurora',
    label: 'FreeHands-Aurora',
    scale: const [
      Color(0xFFF4F6FF),
      Color(0xFFE9EDFF),
      Color(0xFFD6DDFF),
      Color(0xFFB7C2FA),
      Color(0xFF909DF0),
      Color(0xFF6E7BE0),
      Color(0xFF5561C4),
      Color(0xFF414CA3),
      Color(0xFF2E3680),
      Color(0xFF1D2359),
      Color(0xFF151A42),
      Color(0xFF0B0E26),
      Color(0xFF050614),
    ],
    primary: const Color(0xFF7C8CFF),
    accent: const Color(0xFFA78BFA),
    logo: const Color(0xFF8FA2FF),
    glows: const [
      BackdropGlow(
        color: Color(0x427C8CFF),
        center: Alignment(-0.85, -1.2),
        radius: 1.15,
      ),
      BackdropGlow(
        color: Color(0x33A78BFA),
        center: Alignment(1.05, -0.6),
        radius: 1.0,
      ),
      BackdropGlow(
        color: Color(0x2438BDF8),
        center: Alignment(0.1, 1.4),
        radius: 0.9,
      ),
    ],
  ),
  _dark(
    id: 'freehands-sakura',
    label: 'FreeHands-Sakura',
    scale: const [
      Color(0xFFFFF5F8),
      Color(0xFFFFE9F0),
      Color(0xFFFFD3E1),
      Color(0xFFF7B3CA),
      Color(0xFFEC8DAC),
      Color(0xFFDC6B90),
      Color(0xFFBE5278),
      Color(0xFF9C3D60),
      Color(0xFF772D49),
      Color(0xFF521E32),
      Color(0xFF3B1524),
      Color(0xFF241017),
      Color(0xFF15090D),
    ],
    primary: const Color(0xFFF472B6),
    accent: const Color(0xFFFB7185),
    logo: const Color(0xFFF9A8D4),
    glows: const [
      BackdropGlow(
        color: Color(0x3DF472B6),
        center: Alignment(-0.8, -1.15),
        radius: 1.1,
      ),
      BackdropGlow(
        color: Color(0x2EFB7185),
        center: Alignment(1.05, -0.7),
        radius: 0.95,
      ),
      BackdropGlow(
        color: Color(0x21F9A8D4),
        center: Alignment(0.0, 1.45),
        radius: 0.85,
      ),
    ],
  ),
  _dark(
    id: 'freehands-neon',
    label: 'FreeHands-Neon',
    scale: const [
      Color(0xFFF1FFF8),
      Color(0xFFDFFBEC),
      Color(0xFFBEF6D8),
      Color(0xFF8EEBBE),
      Color(0xFF5FDBA1),
      Color(0xFF38C686),
      Color(0xFF22A66D),
      Color(0xFF1A8558),
      Color(0xFF166644),
      Color(0xFF114832),
      Color(0xFF0C3324),
      Color(0xFF072019),
      Color(0xFF04110D),
    ],
    primary: const Color(0xFF34D399),
    accent: const Color(0xFF22D3EE),
    logo: const Color(0xFF5EEAD4),
    glows: const [
      BackdropGlow(
        color: Color(0x3834D399),
        center: Alignment(-0.85, -1.15),
        radius: 1.1,
      ),
      BackdropGlow(
        color: Color(0x2922D3EE),
        center: Alignment(1.05, -0.8),
        radius: 0.95,
      ),
      BackdropGlow(
        color: Color(0x1F5EEAD4),
        center: Alignment(0.0, 1.45),
        radius: 0.85,
      ),
    ],
    grid: 44,
  ),
  _dark(
    id: 'freehands-phosphor',
    label: 'FreeHands-Phosphor',
    scale: const [
      Color(0xFFEAFBF0),
      Color(0xFFCFF5DE),
      Color(0xFFA6E9C2),
      Color(0xFF78D6A2),
      Color(0xFF4FC186),
      Color(0xFF33A96E),
      Color(0xFF268A59),
      Color(0xFF1F6C47),
      Color(0xFF185238),
      Color(0xFF113B29),
      Color(0xFF0B2A1E),
      Color(0xFF061A13),
      Color(0xFF03100B),
    ],
    primary: const Color(0xFF3DDC84),
    accent: const Color(0xFF7CFFB2),
    logo: const Color(0xFFA8FFC9),
    glows: const [
      BackdropGlow(
        color: Color(0x333DDC84),
        center: Alignment(0.0, -1.35),
        radius: 1.15,
      ),
      BackdropGlow(
        color: Color(0x1F7CFFB2),
        center: Alignment(1.1, 1.3),
        radius: 0.95,
      ),
    ],
    grid: 48,
    scanlines: true,
  ),
  _dark(
    id: 'freehands-ember',
    label: 'FreeHands-Ember',
    scale: const [
      Color(0xFFFFF7F3),
      Color(0xFFFBE9E1),
      Color(0xFFEFD3C7),
      Color(0xFFD9B7A8),
      Color(0xFFB99A8B),
      Color(0xFF8E7669),
      Color(0xFF6B5A50),
      Color(0xFF4E423B),
      Color(0xFF332B27),
      Color(0xFF221C19),
      Color(0xFF1A1513),
      Color(0xFF120F0D),
      Color(0xFF0A0807),
    ],
    primary: const Color(0xFFFF7A45),
    accent: const Color(0xFFFFB86B),
    logo: const Color(0xFFFFD9A8),
    glows: const [
      BackdropGlow(
        color: Color(0x38FF7A45),
        center: Alignment(0.0, 1.45),
        radius: 1.2,
      ),
      BackdropGlow(
        color: Color(0x1FFFB86B),
        center: Alignment(-1.0, -1.1),
        radius: 0.95,
      ),
      BackdropGlow(
        color: Color(0x1AFF5A3C),
        center: Alignment(1.1, -0.2),
        radius: 1.0,
      ),
    ],
  ),
];

FreeHandsPalette get defaultPalette => freeHandsPalettes.first;

FreeHandsPalette paletteById(String? id) {
  for (final palette in freeHandsPalettes) {
    if (palette.id == id) return palette;
  }
  return defaultPalette;
}
