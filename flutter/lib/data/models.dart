/// Wire models for the agent-server contract.
///
/// Field names mirror the REST payloads (`snake_case`) so a reader can match
/// them against `src/api/conversation-service/agent-server-conversation-service.types.ts`.
library;

enum ExecutionStatus {
  idle,
  running,
  waitingForConfirmation,
  paused,
  error,
  unknown;

  static ExecutionStatus parse(Object? raw) {
    final value = switch (raw) {
      String s => s,
      Map m => (m['status'] ?? m['value'] ?? '').toString(),
      _ => '',
    };
    final normalised = value.toUpperCase();
    return switch (normalised) {
      'IDLE' => ExecutionStatus.idle,
      'RUNNING' => ExecutionStatus.running,
      'WAITING_FOR_CONFIRMATION' => ExecutionStatus.waitingForConfirmation,
      'PAUSED' => ExecutionStatus.paused,
      'ERROR' || 'FAILED' => ExecutionStatus.error,
      _ => ExecutionStatus.unknown,
    };
  }

  /// Statuses that mean the agent is doing work right now. These float to the
  /// top of the conversation list.
  bool get isActive =>
      this == ExecutionStatus.running ||
      this == ExecutionStatus.waitingForConfirmation;

  String get label => switch (this) {
    ExecutionStatus.idle => 'Idle',
    ExecutionStatus.running => 'Running',
    ExecutionStatus.waitingForConfirmation => 'Waiting',
    ExecutionStatus.paused => 'Paused',
    ExecutionStatus.error => 'Error',
    ExecutionStatus.unknown => 'Unknown',
  };
}

DateTime? _parseTime(Object? raw) {
  if (raw is! String || raw.isEmpty) return null;
  return DateTime.tryParse(raw)?.toLocal();
}

class Conversation {
  const Conversation({
    required this.id,
    this.title,
    this.createdAt,
    this.updatedAt,
    this.status = ExecutionStatus.unknown,
    this.workspaceDir,
    this.repository,
    this.branch,
  });

  final String id;
  final String? title;
  final DateTime? createdAt;
  final DateTime? updatedAt;
  final ExecutionStatus status;

  /// The runtime working directory reported by the agent server. Uploads are
  /// anchored here, never on the workspace the user attached at creation time.
  final String? workspaceDir;

  final String? repository;
  final String? branch;

  /// `updated_at` is the sort key; fall back to creation then epoch so rows
  /// without timestamps stay stable instead of jumping around.
  DateTime get sortTime =>
      updatedAt ?? createdAt ?? DateTime.fromMillisecondsSinceEpoch(0);

  String get displayTitle {
    final trimmed = title?.trim();
    if (trimmed != null && trimmed.isNotEmpty) return trimmed;
    return 'Untitled conversation';
  }

  factory Conversation.fromJson(Map<String, dynamic> json) {
    final workspace = json['workspace'];
    return Conversation(
      id: (json['id'] ?? '').toString(),
      title: json['title'] as String?,
      createdAt: _parseTime(json['created_at']),
      updatedAt: _parseTime(json['updated_at']),
      status: ExecutionStatus.parse(json['execution_status'] ?? json['status']),
      workspaceDir: workspace is Map
          ? (workspace['working_dir'] as String?)?.trim()
          : (json['working_dir'] as String?)?.trim(),
      repository: json['selected_repository'] as String?,
      branch: json['selected_branch'] as String?,
    );
  }

  @override
  bool operator ==(Object other) =>
      other is Conversation &&
      other.id == id &&
      other.title == title &&
      other.updatedAt == updatedAt &&
      other.status == status;

  @override
  int get hashCode => Object.hash(id, title, updatedAt, status);
}

/// One event from a conversation: a message, an action, or a status change.
class AgentEvent {
  const AgentEvent({
    required this.id,
    required this.kind,
    required this.source,
    required this.text,
    this.timestamp,
  });

  final String id;

  /// Raw event kind (`MessageEvent`, `ActionEvent`, `ObservationEvent`, ...).
  final String kind;

  /// `user`, `agent`, or `environment`.
  final String source;
  final String text;
  final DateTime? timestamp;

  bool get isUser => source == 'user';
  bool get isAgent => source == 'agent';

  static AgentEvent fromJson(Map<String, dynamic> json) {
    final message = json['message'];
    final text = switch (message) {
      String s => s,
      Map m => (m['content'] ?? m['text'] ?? '').toString(),
      _ => (json['text'] ?? json['content'] ?? '').toString(),
    };
    return AgentEvent(
      id: (json['id'] ?? json['event_id'] ?? '').toString(),
      kind: (json['kind'] ?? json['type'] ?? json['event_type'] ?? 'Event')
          .toString(),
      source: (json['source'] ?? json['role'] ?? 'agent')
          .toString()
          .toLowerCase(),
      text: text,
      timestamp: _parseTime(json['timestamp'] ?? json['created_at']),
    );
  }

  @override
  bool operator ==(Object other) =>
      other is AgentEvent && other.id == id && other.text == text;

  @override
  int get hashCode => Object.hash(id, text);
}

class UploadedFile {
  const UploadedFile({required this.name, required this.destinationPath});

  final String name;
  final String destinationPath;
}

class UploadFailure {
  const UploadFailure({required this.name, required this.reason});

  final String name;
  final String reason;
}

class UploadResult {
  const UploadResult({this.uploaded = const [], this.skipped = const []});

  final List<UploadedFile> uploaded;
  final List<UploadFailure> skipped;
}
