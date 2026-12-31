import 'dart:async';

import 'package:file_picker/file_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shadcn_ui/shadcn_ui.dart';

import '../../data/agent_server_client.dart';
import '../../data/models.dart';
import '../../data/session_socket.dart';
import '../../theme/freehands_palette.dart';
import '../common/icon_action.dart';

/// One conversation: history, live events, composer, and file attach.
class ChatScreen extends StatefulWidget {
  const ChatScreen({
    super.key,
    required this.client,
    required this.conversation,
    required this.palette,
    required this.onBack,
  });

  final AgentServerClient client;
  final Conversation conversation;
  final FreeHandsPalette palette;
  final VoidCallback onBack;

  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> {
  final TextEditingController _composer = TextEditingController();
  final ScrollController _scroll = ScrollController();
  final List<AgentEvent> _events = [];

  SessionSocket? _socket;
  StreamSubscription<AgentEvent>? _subscription;
  bool _loading = true;
  bool _sending = false;
  bool _uploading = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _loadHistory();
    _connectSocket();
  }

  @override
  void dispose() {
    _subscription?.cancel();
    _socket?.close();
    _composer.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _loadHistory() async {
    try {
      final events = await widget.client.searchEvents(widget.conversation.id);
      if (!mounted) return;
      setState(() {
        _events
          ..clear()
          ..addAll(events);
        _loading = false;
      });
      _scrollToEnd();
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = '$error';
      });
    }
  }

  void _connectSocket() {
    try {
      final socket = SessionSocket(
        widget.client.sessionSocketUrl(widget.conversation.id),
      );
      _socket = socket;
      _subscription = socket.events.listen((event) {
        if (!mounted) return;
        setState(() {
          if (!_events.any((existing) => existing.id == event.id)) {
            _events.add(event);
          }
        });
        _scrollToEnd();
      });
    } catch (_) {
      // The REST history still works when the socket cannot connect; the
      // composer reports failures on send instead.
    }
  }

  void _scrollToEnd() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_scroll.hasClients) return;
      _scroll.animateTo(
        _scroll.position.maxScrollExtent,
        duration: const Duration(milliseconds: 220),
        curve: Curves.easeOut,
      );
    });
  }

  Future<void> _send() async {
    final text = _composer.text.trim();
    if (text.isEmpty || _sending) return;
    setState(() => _sending = true);
    _composer.clear();
    try {
      await widget.client.sendMessage(widget.conversation.id, text);
      if (!mounted) return;
      setState(() {
        _events.add(
          AgentEvent(
            id: 'local-${DateTime.now().microsecondsSinceEpoch}',
            kind: 'MessageEvent',
            source: 'user',
            text: text,
            timestamp: DateTime.now(),
          ),
        );
      });
      _scrollToEnd();
    } catch (error) {
      if (!mounted) return;
      ShadToaster.of(context).show(
        ShadToast.destructive(
          title: const Text('Message not sent'),
          description: Text('$error'),
        ),
      );
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Future<void> _attach() async {
    if (_uploading) return;
    final picked = await FilePicker.pickFiles();
    if (picked.isEmpty) return;

    setState(() => _uploading = true);
    final failures = <String>[];
    for (final file in picked) {
      try {
        // The runtime working directory, not the workspace attached at
        // creation: the server rejects anything outside it with 422.
        await widget.client.uploadFile(
          conversationId: widget.conversation.id,
          workingDir: widget.conversation.workspaceDir ?? '',
          fileName: file.name,
          bytes: await file.readAsBytes(),
        );
      } on AgentServerException catch (error) {
        failures.add(
          '${file.name}: ${error.body.isEmpty ? error.statusCode : error.body}',
        );
      } catch (error) {
        failures.add('${file.name}: $error');
      }
    }
    if (!mounted) return;
    setState(() => _uploading = false);

    if (failures.isEmpty) {
      ShadToaster.of(context)
          .show(ShadToast(title: Text('${picked.length} file(s) uploaded')));
    } else {
      ShadToaster.of(context).show(
        ShadToast.destructive(
          title: const Text('Some files were not uploaded'),
          description: Text(failures.join('\n')),
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final palette = widget.palette;
    final conversation = widget.conversation;

    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 1000),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(8, 8, 12, 8),
              child: Row(
                children: [
                  IconAction(
                    icon: LucideIcons.arrowLeft,
                    palette: palette,
                    tooltip: 'Back to conversations',
                    onPressed: widget.onBack,
                  ),
                  const SizedBox(width: 4),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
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
                        Text(
                          '${conversation.status.label} · ${conversation.id}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            color: palette.stop(500),
                            fontSize: 11,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            Divider(height: 1, color: palette.stop(800)),
            Expanded(child: _messages()),
            Divider(height: 1, color: palette.stop(800)),
            Padding(
              padding: const EdgeInsets.all(10),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  IconAction(
                    icon: LucideIcons.paperclip,
                    palette: palette,
                    tooltip: 'Attach a file',
                    size: 40,
                    busy: _uploading,
                    onPressed: _uploading ? null : _attach,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: ShadInput(
                      controller: _composer,
                      placeholder: const Text('Message the agent'),
                      maxLines: 4,
                      minLines: 1,
                      onSubmitted: (_) => _send(),
                    ),
                  ),
                  const SizedBox(width: 8),
                  IconAction(
                    icon: LucideIcons.send,
                    palette: palette,
                    tooltip: 'Send',
                    size: 40,
                    filled: true,
                    busy: _sending,
                    onPressed: _sending ? null : _send,
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _messages() {
    final palette = widget.palette;
    if (_loading) {
      return Center(child: CircularProgressIndicator(color: palette.primary));
    }
    if (_error != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Text(
            _error!,
            textAlign: TextAlign.center,
            style: TextStyle(color: palette.stop(400), fontSize: 12),
          ),
        ),
      );
    }
    if (_events.isEmpty) {
      return Center(
        child: Text(
          'No events yet. Say something to the agent.',
          style: TextStyle(color: palette.stop(400), fontSize: 12),
        ),
      );
    }
    return ListView.builder(
      controller: _scroll,
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
      itemCount: _events.length,
      itemBuilder: (context, index) =>
          _MessageBubble(event: _events[index], palette: palette),
    );
  }
}

class _MessageBubble extends StatelessWidget {
  const _MessageBubble({required this.event, required this.palette});

  final AgentEvent event;
  final FreeHandsPalette palette;

  @override
  Widget build(BuildContext context) {
    final isUser = event.isUser;
    return Align(
      alignment: isUser ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        margin: const EdgeInsets.symmetric(vertical: 4),
        padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
        constraints: const BoxConstraints(maxWidth: 620),
        decoration: BoxDecoration(
          color: isUser
              ? palette.primary.withValues(alpha: 0.16)
              : palette.stop(925),
          borderRadius: BorderRadius.circular(10),
          border: Border.all(
            color: isUser
                ? palette.primary.withValues(alpha: 0.45)
                : palette.stop(800),
          ),
        ),
        child: Column(
          crossAxisAlignment: isUser
              ? CrossAxisAlignment.end
              : CrossAxisAlignment.start,
          mainAxisSize: MainAxisSize.min,
          children: [
            SelectableText(
              event.text,
              style: TextStyle(
                color: palette.stop(50),
                fontSize: 13,
                height: 1.4,
              ),
            ),
            const SizedBox(height: 4),
            Text(
              event.kind,
              style: TextStyle(color: palette.stop(500), fontSize: 10),
            ),
          ],
        ),
      ),
    );
  }
}
