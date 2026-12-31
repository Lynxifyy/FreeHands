import 'dart:convert';

import 'package:http/http.dart' as http;

import 'models.dart';

/// Thrown when the agent server answers with a non-2xx status.
class AgentServerException implements Exception {
  AgentServerException(this.statusCode, this.body, {this.path = ''});

  final int statusCode;
  final String body;
  final String path;

  @override
  String toString() =>
      'Agent server ${statusCode == 0 ? 'request failed' : statusCode} '
      'on $path${body.isEmpty ? '' : ': $body'}';
}

/// Talks to an agent-server instance.
///
/// The endpoint set is the one Canvas uses
/// (`src/api/conversation-service/agent-server-conversation-service.api.ts`),
/// narrowed to what the Flutter client needs today: conversations, event
/// history, file upload, and the session socket.
class AgentServerClient {
  AgentServerClient({
    required String baseUrl,
    this.sessionApiKey,
    http.Client? httpClient,
  }) : baseUrl = baseUrl.replaceAll(RegExp(r'/+$'), ''),
       _http = httpClient ?? http.Client();

  final String baseUrl;
  final String? sessionApiKey;
  final http.Client _http;

  String? _homeDir;

  Map<String, String> get _headers => {
    if (sessionApiKey != null && sessionApiKey!.isNotEmpty)
      'X-Session-API-Key': sessionApiKey!,
    'Accept': 'application/json',
  };

  Uri _uri(String path, [Map<String, String>? query]) =>
      Uri.parse('$baseUrl$path').replace(queryParameters: query);

  Future<dynamic> _send(
    String method,
    String path, {
    Map<String, String>? query,
    Object? body,
  }) async {
    final uri = _uri(path, query);
    final request = http.Request(method, uri)..headers.addAll(_headers);
    if (body != null) {
      request.headers['Content-Type'] = 'application/json';
      request.body = jsonEncode(body);
    }
    final response = await http.Response.fromStream(await _http.send(request));
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw AgentServerException(
        response.statusCode,
        response.body,
        path: path,
      );
    }
    if (response.body.isEmpty) return null;
    return jsonDecode(response.body);
  }

  /// Conversations, newest first as the server reports them.
  Future<List<Conversation>> listConversations({int limit = 50}) async {
    final payload = await _send(
      'GET',
      '/api/v1/app-conversations',
      query: {'limit': '$limit'},
    );
    return _conversationsFrom(payload);
  }

  /// Free-text search across conversations (title and repository).
  Future<List<Conversation>> searchConversations(
    String query, {
    int limit = 50,
  }) async {
    final payload = await _send(
      'GET',
      '/api/v1/app-conversations/search',
      query: {
        'limit': '$limit',
        if (query.trim().isNotEmpty) 'title__contains': query.trim(),
      },
    );
    return _conversationsFrom(payload);
  }

  List<Conversation> _conversationsFrom(dynamic payload) {
    final items = switch (payload) {
      List list => list,
      Map map => (map['items'] ?? map['conversations'] ?? const []) as List,
      _ => const [],
    };
    return items
        .whereType<Map>()
        .map((item) => Conversation.fromJson(item.cast<String, dynamic>()))
        .where((conversation) => conversation.id.isNotEmpty)
        .toList();
  }

  Future<Conversation> getConversation(String conversationId) async {
    final payload = await _send(
      'GET',
      '/api/v1/app-conversations/$conversationId',
    );
    if (payload is! Map) {
      throw AgentServerException(0, 'Unexpected payload', path: conversationId);
    }
    return Conversation.fromJson(payload.cast<String, dynamic>());
  }

  /// Event history for a conversation, oldest first so it appends naturally.
  Future<List<AgentEvent>> searchEvents(
    String conversationId, {
    int limit = 100,
  }) async {
    final payload = await _send(
      'GET',
      '/api/v1/conversation/$conversationId/events/search',
      query: {'limit': '$limit', 'sort_order': 'TIMESTAMP_ASC'},
    );
    final items = switch (payload) {
      List list => list,
      Map map => (map['items'] ?? map['events'] ?? const []) as List,
      _ => const [],
    };
    return items
        .whereType<Map>()
        .map((item) => AgentEvent.fromJson(item.cast<String, dynamic>()))
        .toList();
  }

  Future<void> sendMessage(String conversationId, String text) async {
    await _send(
      'POST',
      '/api/v1/app-conversations/$conversationId/messages',
      body: {'message': text},
    );
  }

  /// The home directory the agent server resolves relative paths against.
  Future<String> homeDir() async {
    final cached = _homeDir;
    if (cached != null) return cached;
    final payload = await _send('GET', '/api/file/home');
    final home = switch (payload) {
      String value => value,
      Map map =>
        (map['home'] ?? map['home_dir'] ?? map['path'] ?? '').toString(),
      _ => '',
    };
    _homeDir = home;
    return home;
  }

  /// Absolute directory a conversation's uploads land in.
  ///
  /// Ported from `buildWorkspaceUploadPath`: relative working directories are
  /// anchored against the server home, because `workspace/project/<hex>` would
  /// otherwise resolve to `/workspace/...` at the filesystem root, which is a
  /// read-only mount on macOS and fresh containers.
  Future<String> resolveUploadDir({
    required String workingDir,
    required String conversationId,
  }) async {
    final trimmed = workingDir.trim();
    final normalised = trimmed.replaceAll(RegExp(r'/+$'), '');
    if (normalised.startsWith('/')) return normalised;

    final relative = normalised.isNotEmpty
        ? normalised
        : 'workspace/project/$conversationId';
    final home = (await homeDir()).replaceAll(RegExp(r'/+$'), '');
    if (home.isEmpty) return relative;
    return '$home/$relative';
  }

  /// Uploads one file into the conversation's workspace.
  ///
  /// [workingDir] must be the conversation's runtime working directory, never
  /// the workspace the user attached when creating it: the server rejects any
  /// path outside the runtime workspace with 422.
  Future<UploadedFile> uploadFile({
    required String conversationId,
    required String workingDir,
    required String fileName,
    required List<int> bytes,
  }) async {
    final safeName = sanitizeFileName(fileName);
    final dir = await resolveUploadDir(
      workingDir: workingDir,
      conversationId: conversationId,
    );
    final destination = '$dir/$safeName';

    final request = http.MultipartRequest(
      'POST',
      _uri('/api/file/upload', {'path': destination}),
    )..headers.addAll(_headers);
    request.files.add(
      http.MultipartFile.fromBytes('file', bytes, filename: safeName),
    );

    final response = await http.Response.fromStream(await _http.send(request));
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw AgentServerException(
        response.statusCode,
        response.body,
        path: '/api/file/upload',
      );
    }
    return UploadedFile(name: safeName, destinationPath: destination);
  }

  /// `ws(s)://host/sockets/session/{id}` — the envelope socket that carries
  /// durable events plus stream-progress frames.
  Uri sessionSocketUrl(String conversationId) {
    final base = Uri.parse(baseUrl);
    return base.replace(
      scheme: base.scheme == 'https' ? 'wss' : 'ws',
      path: '/sockets/session/$conversationId',
      queryParameters: {
        if (sessionApiKey != null && sessionApiKey!.isNotEmpty)
          'session_api_key': sessionApiKey!,
      },
    );
  }

  void close() => _http.close();
}

/// Strips directory separators and traversal so an upload cannot escape the
/// resolved directory.
String sanitizeFileName(String name) {
  final base = name.split(RegExp(r'[/\\]')).last.trim();
  final cleaned = base.replaceAll(RegExp(r'[^\w.\- ()[\]]'), '_');
  if (cleaned.isEmpty || cleaned == '.' || cleaned == '..') return 'upload';
  return cleaned;
}
