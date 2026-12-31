import 'models.dart';

/// Ordering for the conversation list.
///
/// Ported from `sortConversationsByField` in
/// `src/components/features/conversation-panel/conversation-panel-list-helpers.ts`:
/// a conversation the agent is working in is what the user is most likely to
/// open next, so it outranks every idle row instead of sinking below newer ones.
List<Conversation> sortConversations(
  Iterable<Conversation> conversations, {
  bool runningFirst = true,
}) {
  final sorted = conversations.toList();
  sorted.sort((a, b) {
    if (runningFirst) {
      final byActivity =
          (a.status.isActive ? 0 : 1) - (b.status.isActive ? 0 : 1);
      if (byActivity != 0) return byActivity;
    }
    return b.sortTime.compareTo(a.sortTime);
  });
  return sorted;
}

/// A list section: conversations that share a workspace directory.
class ConversationGroup {
  const ConversationGroup({required this.label, required this.conversations});

  final String label;
  final List<Conversation> conversations;

  DateTime get latest => conversations.first.sortTime;
}

/// Groups rows by workspace so the list reads as projects, then orders the
/// groups by their most recent conversation.
List<ConversationGroup> groupConversations(
  Iterable<Conversation> conversations, {
  bool runningFirst = true,
}) {
  final buckets = <String, List<Conversation>>{};
  for (final conversation in conversations) {
    final key = conversation.workspaceDir?.trim().isNotEmpty == true
        ? conversation.workspaceDir!
        : 'No workspace';
    buckets.putIfAbsent(key, () => []).add(conversation);
  }

  final groups = buckets.entries
      .map(
        (entry) => ConversationGroup(
          label: _shortenWorkspace(entry.key),
          conversations: sortConversations(
            entry.value,
            runningFirst: runningFirst,
          ),
        ),
      )
      .toList();

  groups.sort((a, b) => b.latest.compareTo(a.latest));
  return groups;
}

String _shortenWorkspace(String path) {
  final parts = path.split('/').where((part) => part.isNotEmpty).toList();
  if (parts.length <= 2) return path;
  return parts.sublist(parts.length - 2).join('/');
}
