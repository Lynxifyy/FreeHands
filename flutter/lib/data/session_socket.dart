import 'dart:async';
import 'dart:convert';

import 'package:web_socket_channel/web_socket_channel.dart';

import 'models.dart';

/// Live event stream for one conversation.
///
/// Wraps `/sockets/session/{id}`, which speaks the envelope protocol: durable
/// events plus stream-progress frames on one socket. Frames that are not
/// message-bearing (heartbeats, acks, token deltas) are dropped rather than
/// surfaced as blank bubbles.
class SessionSocket {
  SessionSocket(Uri url, {WebSocketChannel Function(Uri url)? connect})
    : _channel = (connect ?? WebSocketChannel.connect)(url);

  final WebSocketChannel _channel;

  Stream<AgentEvent> get events => _channel.stream
      .map((frame) => frame is String ? frame : utf8.decode(frame as List<int>))
      .map(parseFrame)
      .where((event) => event != null)
      .cast<AgentEvent>();

  Future<void> get ready => _channel.ready;

  void close() {
    unawaited(_channel.sink.close());
  }
}

/// Extracts the message event from one socket frame, or null when the frame
/// carries no user-visible text.
AgentEvent? parseFrame(String raw) {
  final Object? decoded;
  try {
    decoded = jsonDecode(raw);
  } on FormatException {
    return null;
  }
  if (decoded is! Map) return null;
  final frame = decoded.cast<String, dynamic>();

  final inner = frame['event'];
  final payload = inner is Map ? inner.cast<String, dynamic>() : frame;

  final kind =
      (payload['kind'] ?? payload['type'] ?? payload['event_type'] ?? '')
          .toString();
  if (kind.isEmpty || !kind.toLowerCase().contains('message')) return null;

  final event = AgentEvent.fromJson(payload);
  if (event.text.trim().isEmpty) return null;
  return event;
}
