import 'package:material_ui/material_ui.dart';
import 'package:shadcn_ui/shadcn_ui.dart';

import '../../app_controller.dart';
import '../../data/models.dart';
import '../../theme/freehands_palette.dart';
import '../chat/chat_screen.dart';
import '../common/backdrop.dart';
import '../common/icon_action.dart';
import '../conversations/conversation_list_screen.dart';
import '../settings/connection_screen.dart';
import '../settings/theme_picker.dart';
import '../splash/stacked_boxes_mark.dart';

enum ShellTab { chats, themes, connection }

/// The app frame: brand header, animated tab strip, and the active section.
class AppShell extends StatefulWidget {
  const AppShell({
    super.key,
    required this.controller,
    this.initialBaseUrl = '',
    this.initialSessionKey = '',
  });

  final FreeHandsController controller;
  final String initialBaseUrl;
  final String initialSessionKey;

  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> {
  ShellTab _tab = ShellTab.chats;
  Conversation? _open;

  @override
  Widget build(BuildContext context) {
    final palette = widget.controller.palette;

    return FreeHandsBackdropView(
      backdrop: palette.backdrop,
      child: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Center(
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 1000),
                child: _Header(controller: widget.controller, palette: palette),
              ),
            ),
            Expanded(
              child: AnimatedSwitcher(
                duration: const Duration(milliseconds: 260),
                switchInCurve: Curves.easeOutCubic,
                switchOutCurve: Curves.easeInCubic,
                transitionBuilder: (child, animation) {
                  final slide = Tween<Offset>(
                    begin: const Offset(0.02, 0),
                    end: Offset.zero,
                  ).animate(animation);
                  return FadeTransition(
                    opacity: animation,
                    child: SlideTransition(position: slide, child: child),
                  );
                },
                child: _content(palette),
              ),
            ),
            if (_open == null)
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
                child: ShadTabs<ShellTab>(
                  value: _tab,
                  scrollable: true,
                  onChanged: (tab) => setState(() => _tab = tab),
                  tabBarConstraints: const BoxConstraints(maxWidth: 460),
                  contentConstraints: const BoxConstraints.tightFor(height: 0),
                  tabs: const [
                    ShadTab(
                      value: ShellTab.chats,
                      size: ShadButtonSize.sm,
                      padding: EdgeInsets.symmetric(horizontal: 10),
                      content: SizedBox.shrink(),
                      child: Text('Chats'),
                    ),
                    ShadTab(
                      value: ShellTab.themes,
                      size: ShadButtonSize.sm,
                      padding: EdgeInsets.symmetric(horizontal: 10),
                      content: SizedBox.shrink(),
                      child: Text('Themes'),
                    ),
                    ShadTab(
                      value: ShellTab.connection,
                      size: ShadButtonSize.sm,
                      padding: EdgeInsets.symmetric(horizontal: 10),
                      content: SizedBox.shrink(),
                      child: Text('Connection'),
                    ),
                  ],
                ),
              ),
          ],
        ),
      ),
    );
  }

  Widget _content(FreeHandsPalette palette) {
    final open = _open;
    if (open != null) {
      final client = widget.controller.client;
      if (client == null) {
        return const SizedBox.shrink();
      }
      return ChatScreen(
        key: ValueKey('chat-${open.id}'),
        client: client,
        conversation: open,
        palette: palette,
        onBack: () => setState(() => _open = null),
      );
    }

    return switch (_tab) {
      ShellTab.chats => ConversationListScreen(
          key: const ValueKey('chats'),
          controller: widget.controller,
          palette: palette,
          onOpen: (conversation) => setState(() => _open = conversation),
        ),
      ShellTab.themes => ThemePicker(
          key: const ValueKey('themes'),
          controller: widget.controller,
        ),
      ShellTab.connection => ConnectionScreen(
          key: const ValueKey('connection'),
          controller: widget.controller,
          palette: palette,
          initialBaseUrl: widget.initialBaseUrl,
          initialSessionKey: widget.initialSessionKey,
        ),
    };
  }
}

class _Header extends StatelessWidget {
  const _Header({required this.controller, required this.palette});

  final FreeHandsController controller;
  final FreeHandsPalette palette;

  @override
  Widget build(BuildContext context) {
    final connected = controller.hasBackend;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
      child: Row(
        children: [
          StackedBoxesGlyph(
            color: palette.logo,
            accent: palette.primary,
            size: 34,
          ),
          const SizedBox(width: 10),
          Text(
            'FreeHands',
            style: TextStyle(
              color: palette.stop(50),
              fontSize: 16,
              fontWeight: FontWeight.w700,
              letterSpacing: 0.4,
            ),
          ),
          const SizedBox(width: 10),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(999),
              border: Border.all(
                color: connected ? palette.primary : palette.stop(700),
              ),
              color: connected
                  ? palette.primary.withValues(alpha: 0.12)
                  : Colors.transparent,
            ),
            child: Text(
              connected
                  ? '${controller.conversations.length} conversations'
                  : 'not connected',
              style: TextStyle(
                color: connected ? palette.primary : palette.stop(400),
                fontSize: 10,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
          const Spacer(),
          IconAction(
            icon: LucideIcons.refreshCw,
            palette: palette,
            tooltip: 'Refresh',
            busy: controller.loading,
            onPressed: controller.loading ? null : () => controller.refresh(),
          ),
        ],
      ),
    );
  }
}
