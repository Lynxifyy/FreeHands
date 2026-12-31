import 'package:material_ui/material_ui.dart';
import 'package:shadcn_ui/shadcn_ui.dart';

import '../../app_controller.dart';
import '../../data/conversation_sort.dart';
import '../../data/models.dart';
import '../../theme/freehands_palette.dart';
import '../common/icon_action.dart';
import 'conversation_card.dart';

/// The conversation list: search, workspace sections, and running-first order.
class ConversationListScreen extends StatefulWidget {
  const ConversationListScreen({
    super.key,
    required this.controller,
    required this.palette,
    required this.onOpen,
  });

  final FreeHandsController controller;
  final FreeHandsPalette palette;
  final void Function(Conversation conversation) onOpen;

  @override
  State<ConversationListScreen> createState() => _ConversationListScreenState();
}

class _ConversationListScreenState extends State<ConversationListScreen> {
  final TextEditingController _search = TextEditingController();
  String _query = '';

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  List<Conversation> get _filtered {
    final query = _query.trim().toLowerCase();
    if (query.isEmpty) return widget.controller.conversations;
    return widget.controller.conversations.where((conversation) {
      return conversation.displayTitle.toLowerCase().contains(query) ||
          (conversation.repository?.toLowerCase().contains(query) ?? false) ||
          (conversation.workspaceDir?.toLowerCase().contains(query) ?? false);
    }).toList();
  }

  @override
  Widget build(BuildContext context) {
    final palette = widget.palette;
    final groups = groupConversations(_filtered);
    final total = widget.controller.conversations.length;

    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 1000),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
              child: Row(
                mainAxisSize: MainAxisSize.max,
                children: [
                  Expanded(
                    child: ShadInput(
                      controller: _search,
                      placeholder: const Text('Search conversations'),
                      leading: Icon(
                        LucideIcons.search,
                        size: 16,
                        color: palette.stop(400),
                      ),
                      onChanged: (value) => setState(() => _query = value),
                    ),
                  ),
                  const SizedBox(width: 8),
                  IconAction(
                    icon: LucideIcons.refreshCw,
                    palette: palette,
                    tooltip: 'Refresh',
                    busy: widget.controller.loading,
                    onPressed: widget.controller.loading
                        ? null
                        : () => widget.controller.refresh(),
                  ),
                ],
              ),
            ),
            Expanded(
              child: AnimatedSwitcher(
                duration: const Duration(milliseconds: 220),
                child: _body(groups, total),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _body(List<ConversationGroup> groups, int total) {
    final palette = widget.palette;
    final controller = widget.controller;

    if (!controller.hasBackend) {
      return _Message(
        key: const ValueKey('no-backend'),
        palette: palette,
        title: 'No agent server connected',
        body: 'Open Connection and point the app at your agent server URL.',
      );
    }
    if (controller.loading && total == 0) {
      return Center(
        key: const ValueKey('loading'),
        child: CircularProgressIndicator(color: palette.primary),
      );
    }
    if (controller.error != null) {
      return _Message(
        key: const ValueKey('error'),
        palette: palette,
        title: 'Could not load conversations',
        body: controller.error!,
      );
    }
    if (groups.isEmpty) {
      return _Message(
        key: const ValueKey('empty'),
        palette: palette,
        title: _query.isEmpty ? 'No conversations yet' : 'No matches',
        body: _query.isEmpty
            ? 'Start one from Canvas or the CLI and it will appear here.'
            : 'Nothing matches "$_query".',
      );
    }

    return ListView.builder(
      key: const ValueKey('list'),
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
      // Keep rows readable on a wide desktop window instead of stretching the
      // meta line to the far edge.
      shrinkWrap: false,
      itemCount: groups.length,
      itemBuilder: (context, index) {
        final group = groups[index];
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: EdgeInsets.only(top: index == 0 ? 0 : 16, bottom: 6),
              child: Row(
                children: [
                  Icon(LucideIcons.folder, size: 12, color: palette.stop(500)),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      group.label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(
                        color: palette.stop(400),
                        fontSize: 11,
                        fontWeight: FontWeight.w600,
                        letterSpacing: 0.6,
                      ),
                    ),
                  ),
                  Text(
                    '${group.conversations.length}',
                    style: TextStyle(color: palette.stop(500), fontSize: 11),
                  ),
                ],
              ),
            ),
            for (final conversation in group.conversations)
              ConversationCard(
                key: ValueKey(conversation.id),
                conversation: conversation,
                palette: palette,
                onTap: () => widget.onOpen(conversation),
              ),
          ],
        );
      },
    );
  }
}

class _Message extends StatelessWidget {
  const _Message({
    super.key,
    required this.palette,
    required this.title,
    required this.body,
  });

  final FreeHandsPalette palette;
  final String title;
  final String body;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(
              title,
              textAlign: TextAlign.center,
              style: TextStyle(
                color: palette.stop(100),
                fontSize: 15,
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 8),
            Text(
              body,
              textAlign: TextAlign.center,
              style: TextStyle(color: palette.stop(400), fontSize: 12),
            ),
          ],
        ),
      ),
    );
  }
}
