import 'package:material_ui/material_ui.dart';

import '../../theme/freehands_palette.dart';

/// Square icon button with its own press animation.
///
/// Used instead of a themed button wherever the control is icon-only: the
/// design-system button enforces text padding that overflows a 36 px square.
class IconAction extends StatefulWidget {
  const IconAction({
    super.key,
    required this.icon,
    required this.palette,
    required this.onPressed,
    this.tooltip,
    this.size = 36,
    this.filled = false,
    this.busy = false,
  });

  final IconData icon;
  final FreeHandsPalette palette;
  final VoidCallback? onPressed;
  final String? tooltip;
  final double size;
  final bool filled;
  final bool busy;

  @override
  State<IconAction> createState() => _IconActionState();
}

class _IconActionState extends State<IconAction> {
  bool _pressed = false;

  @override
  Widget build(BuildContext context) {
    final palette = widget.palette;
    final enabled = widget.onPressed != null;
    final background = widget.filled
        ? palette.primary
        : palette.stop(900).withValues(alpha: 0.6);
    final foreground = widget.filled
        ? palette.primaryForeground
        : palette.stop(100);

    final button = MouseRegion(
      cursor: enabled ? SystemMouseCursors.click : SystemMouseCursors.basic,
      child: GestureDetector(
        onTapDown: enabled ? (_) => setState(() => _pressed = true) : null,
        onTapCancel: () => setState(() => _pressed = false),
        onTapUp: (_) => setState(() => _pressed = false),
        onTap: widget.onPressed,
        child: AnimatedScale(
          scale: _pressed ? 0.92 : 1,
          duration: const Duration(milliseconds: 110),
          curve: Curves.easeOut,
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 140),
            width: widget.size,
            height: widget.size,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: background,
              borderRadius: BorderRadius.circular(8),
              border: Border.all(
                color: widget.filled ? palette.primary : palette.stop(800),
              ),
            ),
            child: widget.busy
                ? SizedBox(
                    width: 14,
                    height: 14,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: foreground,
                    ),
                  )
                : Icon(
                    widget.icon,
                    size: widget.size * 0.44,
                    color: enabled
                        ? foreground
                        : foreground.withValues(alpha: 0.4),
                  ),
          ),
        ),
      ),
    );

    final tooltip = widget.tooltip;
    if (tooltip == null) return button;
    return Tooltip(message: tooltip, child: button);
  }
}
