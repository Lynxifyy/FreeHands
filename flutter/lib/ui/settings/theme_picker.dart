import 'package:material_ui/material_ui.dart';

import '../../app_controller.dart';
import '../../theme/freehands_palette.dart';
import '../../theme/palettes.dart';
import '../common/backdrop.dart';

/// Palette gallery. Each swatch previews its own backdrop, so the choice is
/// visible before it is applied.
class ThemePicker extends StatelessWidget {
  const ThemePicker({super.key, required this.controller});

  final FreeHandsController controller;

  @override
  Widget build(BuildContext context) {
    final active = controller.palette;
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 1000),
        child: GridView.builder(
          padding: const EdgeInsets.all(16),
          gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
            maxCrossAxisExtent: 260,
            mainAxisExtent: 132,
            crossAxisSpacing: 12,
            mainAxisSpacing: 12,
          ),
          itemCount: freeHandsPalettes.length,
          itemBuilder: (context, index) {
            final palette = freeHandsPalettes[index];
            final selected = palette.id == active.id;
            return _Swatch(
              palette: palette,
              selected: selected,
              onTap: () => controller.selectPalette(palette),
            );
          },
        ),
      ),
    );
  }
}

class _Swatch extends StatefulWidget {
  const _Swatch({
    required this.palette,
    required this.selected,
    required this.onTap,
  });

  final FreeHandsPalette palette;
  final bool selected;
  final VoidCallback onTap;

  @override
  State<_Swatch> createState() => _SwatchState();
}

class _SwatchState extends State<_Swatch> {
  bool _pressed = false;

  @override
  Widget build(BuildContext context) {
    final palette = widget.palette;
    return GestureDetector(
      onTapDown: (_) => setState(() => _pressed = true),
      onTapCancel: () => setState(() => _pressed = false),
      onTapUp: (_) => setState(() => _pressed = false),
      onTap: widget.onTap,
      child: AnimatedScale(
        scale: _pressed ? 0.97 : 1,
        duration: const Duration(milliseconds: 110),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 180),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(10),
            border: Border.all(
              color: widget.selected ? palette.primary : palette.stop(700),
              width: widget.selected ? 2 : 1,
            ),
          ),
          child: ClipRRect(
            borderRadius: BorderRadius.circular(9),
            child: Stack(
              fit: StackFit.expand,
              children: [
                FreeHandsBackdropView(
                  backdrop: palette.backdrop,
                  child: Padding(
                    padding: const EdgeInsets.all(10),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      mainAxisAlignment: MainAxisAlignment.end,
                      children: [
                        Row(
                          children: [
                            _Dot(color: palette.primary),
                            const SizedBox(width: 4),
                            _Dot(color: palette.accent),
                            const SizedBox(width: 4),
                            _Dot(color: palette.logo),
                          ],
                        ),
                        const SizedBox(height: 8),
                        Text(
                          palette.label,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            color: palette.stop(50),
                            fontSize: 12,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                if (widget.selected)
                  Positioned(
                    top: 8,
                    right: 8,
                    child: Container(
                      padding: const EdgeInsets.all(3),
                      decoration: BoxDecoration(
                        color: palette.primary,
                        shape: BoxShape.circle,
                      ),
                      child: Icon(
                        Icons.check,
                        size: 12,
                        color: palette.primaryForeground,
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _Dot extends StatelessWidget {
  const _Dot({required this.color});

  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 8,
      height: 8,
      decoration: BoxDecoration(color: color, shape: BoxShape.circle),
    );
  }
}
