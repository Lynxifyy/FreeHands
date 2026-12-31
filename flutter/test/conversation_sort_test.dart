import 'package:flutter_test/flutter_test.dart';
import 'package:freehands/data/conversation_sort.dart';
import 'package:freehands/data/models.dart';

Conversation _conversation(
  String id, {
  ExecutionStatus status = ExecutionStatus.idle,
  int updatedMinutesAgo = 0,
  String? workspace = 'workspace/project/alpha',
}) {
  final updated = DateTime(
    2026,
    12,
    31,
    12,
  ).subtract(Duration(minutes: updatedMinutesAgo));
  return Conversation(
    id: id,
    title: id,
    createdAt: updated,
    updatedAt: updated,
    status: status,
    workspaceDir: workspace,
  );
}

void main() {
  group('sortConversations', () {
    test('floats a running conversation above newer idle ones', () {
      final idleNewest = _conversation('idle-new');
      final idleOlder = _conversation('idle-old', updatedMinutesAgo: 90);
      final running = _conversation(
        'running',
        status: ExecutionStatus.running,
        updatedMinutesAgo: 600,
      );

      final sorted = sortConversations([idleNewest, idleOlder, running]);

      expect(sorted.map((c) => c.id), ['running', 'idle-new', 'idle-old']);
    });

    test('treats waiting-for-confirmation as active', () {
      final waiting = _conversation(
        'waiting',
        status: ExecutionStatus.waitingForConfirmation,
        updatedMinutesAgo: 300,
      );
      final idle = _conversation('idle', updatedMinutesAgo: 1);

      expect(sortConversations([idle, waiting]).first.id, 'waiting');
    });

    test('orders by recency when nothing is active', () {
      final older = _conversation('older', updatedMinutesAgo: 30);
      final newer = _conversation('newer', updatedMinutesAgo: 2);

      expect(sortConversations([older, newer]).map((c) => c.id), [
        'newer',
        'older',
      ]);
    });

    test('keeps recency order when runningFirst is off', () {
      final running = _conversation(
        'running',
        status: ExecutionStatus.running,
        updatedMinutesAgo: 600,
      );
      final idle = _conversation('idle', updatedMinutesAgo: 1);

      expect(
        sortConversations([
          running,
          idle,
        ], runningFirst: false).map((c) => c.id),
        ['idle', 'running'],
      );
    });
  });

  group('groupConversations', () {
    test('buckets by workspace and orders groups by latest activity', () {
      final alpha = _conversation('a1', updatedMinutesAgo: 120);
      final beta = _conversation(
        'b1',
        updatedMinutesAgo: 5,
        workspace: 'workspace/project/beta',
      );

      final groups = groupConversations([alpha, beta]);

      expect(groups.map((g) => g.label), ['project/beta', 'project/alpha']);
      expect(groups.first.conversations.single.id, 'b1');
    });

    test('labels conversations without a workspace', () {
      final orphan = _conversation('orphan', workspace: null);

      expect(groupConversations([orphan]).single.label, 'No workspace');
    });
  });
}
