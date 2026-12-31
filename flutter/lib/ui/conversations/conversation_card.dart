import 'package:material_ui/material_ui.dart';

import '../../data/models.dart';
import '../../theme/freehands_palette.dart';

/// One conversation row.
///
/// Rows are deliberately not tiles: a hairline border, a 10 px radius, and a
/// 3 px accent rail on the left keep them scannable at a glance, which the old
/// borderless rounded cards were not.
class ConversationCard extends StatefulWidget {
  const ConversationCard({
    super.key,
    required this.conversation,
    required this.palette,
    required this.onTap,
    this.selected = false,
  });

  final Conversation conversation;
  final FreeHandsPalette palette;
  final VoidCallback onTap;
  final bool selected;

  @override
  State<ConversationCard> createState() => _ConversationCardState();
}

class _ConversationCardState extends State<ConversationCard> {
  bool _pressed = false;

  @override
  Widget build(BuildContext context) {
    final palette = widget.palette;
    final conversation = widget.conversation;
    final active = conversation.status.isActive;
    final borderColor =
        widget.selected ? palette.primary : palette.stop(800);
    final surface = widget.selected ? palette.stop(900) : palette.stop(925);

    return MouseRegion(
      cursor: SystemMouseCursors.click,
      child: GestureDetector(
        onTapDown: (_) => setState(() => _pressed = true),
        onTapCancel: () => setState(() => _pressed = false),
        onTapUp: (_) => setState(() => _pressed = false),
        onTap: widget.onTap,
        child: AnimatedScale(
          scale: _pressed ? 0.985 : 1,
          duration: const Duration(milliseconds: 110),
          curve: Curves.easeOut,
          child: AnimatedContainer(
            duration: const Duration(milliseconds: 160),
            curve: Curves.easeOut,
            margin: const EdgeInsets.symmetric(vertical: 3),
            decoration: BoxDecoration(
              color: surface,
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: borderColor, width: 1),
            ),
            child: ClipRRect(
              borderRadius: BorderRadius.circular(9),
              child: IntrinsicHeight(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    AnimatedContainer(
                      duration: const Duration(milliseconds: 160),
                      width: 3,
                      color: active
                          ? palette.primary
                          : widget.selected
                              ? palette.accent
                              : Colors.transparent,
                    ),
                    Expanded(
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(12, 10, 12, 10),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              conversation.displayTitle,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                color: palette.stop(50),
                                fontSize: 14,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                            const SizedBox(height: 4),
                            Row(
                              children: [
                                _StatusDot(
                                  palette: palette,
                                  active: active,
                                  status: conversation.status,
                                ),
                                const SizedBox(width: 6),
                                Text(
                                  conversation.status.label,
                                  style: TextStyle(
                                    color: active
                                        ? palette.primary
                                        : palette.stop(400),
                                    fontSize: 11,
                                    fontWeight: FontWeight.w500,
                                  ),
                                ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Text(
                                    _meta(conversation),
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: TextStyle(
                                      color: palette.stop(400),
                                      fontSize: 11,
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 8),
                                Text(
                                  relativeTime(conversation.sortTime),
                                  style: TextStyle(
                                    color: palette.stop(500),
                                    fontSize: 11,
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  String _meta(Conversation conversation) {
    final parts = <String>[
      if (conversation.repository != null) conversation.repository!,
      if (conversation.workspaceDir != null)
        conversation.workspaceDir!.split('/').last,
    ];
    return parts.isEmpty ? conversation.id : parts.join(' · ');
  }
}

class _StatusDot extends StatefulWidget {
  const _StatusDot({
    required this.palette,
    required this.active,
    required this.status,
  });

  final FreeHandsPalette palette;
  final bool active;
  final ExecutionStatus status;

  @override
  State<_StatusDot> createState() => _StatusDotState();
}

class _StatusDotState extends State<_StatusDot>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: const Duration(milliseconds: 1100),
  );

  @override
  void initState() {
    super.initState();
    if (widget.active) _controller.repeat(reverse: true);
  }

  @override
  void didUpdateWidget(covariant _StatusDot oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.active && !_controller.isAnimating) {
      _controller.repeat(reverse: true);
    } else if (!widget.active && _controller.isAnimating) {
      _controller.stop();
      _controller.value = 1;
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final color = switch (widget.status) {
      ExecutionStatus.running || ExecutionStatus.waitingForConfirmation =>
        widget.palette.primary,
      ExecutionStatus.error => widget.palette.destructive,
      ExecutionStatus.paused => widget.palette.accent,
      _ => widget.palette.stop(500),
    };
    return AnimatedBuilder(
      animation: _controller,
      builder: (context, _) {
        final pulse = widget.active ? 0.55 + 0.45 * _controller.value : 1.0;
        return Container(
          width: 7,
          height: 7,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            color: color.withValues(alpha: pulse),
            boxShadow: widget.active
                ? [
                    BoxShadow(
                      color: color.withValues(alpha: 0.35 * pulse),
                      blurRadius: 6,
                      spreadRadius: 1,
                    ),
                  ]
                : null,
          ),
        );
      },
    );
  }
}

/// Compact "3m", "2h", "5d" stamp for a row.
String relativeTime(DateTime time, {DateTime? now}) {
  final reference = now ?? DateTime.now();
  final delta = reference.difference(time);
  if (delta.isNegative) return 'now';
  if (delta.inSeconds < 60) return '${delta.inSeconds}s';
  if (delta.inMinutes < 60) return '${delta.inMinutes}m';
  if (delta.inHours < 24) return '${delta.inHours}h';
  if (delta.inDays < 30) return '${delta.inDays}d';
  return '${(delta.inDays / 30).floor()}mo';
}
