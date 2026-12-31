import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:freehands/data/agent_server_client.dart';
import 'package:freehands/data/models.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

AgentServerClient _client(
  Future<http.Response> Function(http.Request request) handler, {
  String baseUrl = 'http://localhost:8000',
}) {
  return AgentServerClient(
    baseUrl: baseUrl,
    sessionApiKey: 'secret',
    httpClient: MockClient(handler),
  );
}

void main() {
  group('uploadFile', () {
    test('anchors a relative working dir against the server home', () async {
      final seenPaths = <String>[];
      final client = _client((request) async {
        if (request.url.path == '/api/file/home') {
          return http.Response(jsonEncode({'home': '/home/agent'}), 200);
        }
        seenPaths.add(request.url.queryParameters['path']!);
        return http.Response(jsonEncode({'success': true}), 200);
      });

      final uploaded = await client.uploadFile(
        conversationId: 'conv-1',
        workingDir: 'workspace/project/conv-1',
        fileName: 'notes.txt',
        bytes: utf8.encode('hello'),
      );

      expect(
        uploaded.destinationPath,
        '/home/agent/workspace/project/conv-1/notes.txt',
      );
      expect(seenPaths, ['/home/agent/workspace/project/conv-1/notes.txt']);
    });

    test('keeps an absolute working dir untouched', () async {
      final client = _client((request) async {
        if (request.url.path == '/api/file/home') {
          return http.Response(jsonEncode({'home': '/home/agent'}), 200);
        }
        return http.Response(jsonEncode({'success': true}), 200);
      });

      final uploaded = await client.uploadFile(
        conversationId: 'conv-1',
        workingDir: '/srv/work/project',
        fileName: 'notes.txt',
        bytes: utf8.encode('hello'),
      );

      expect(uploaded.destinationPath, '/srv/work/project/notes.txt');
    });

    test('surfaces the 422 body instead of a silent failure', () async {
      final client = _client((request) async {
        if (request.url.path == '/api/file/home') {
          return http.Response(jsonEncode({'home': '/home/agent'}), 200);
        }
        return http.Response(
          jsonEncode({
            'detail': 'path must be inside the conversation workspace',
          }),
          422,
        );
      });

      await expectLater(
        client.uploadFile(
          conversationId: 'conv-1',
          workingDir: 'workspace/project/conv-1',
          fileName: 'notes.txt',
          bytes: utf8.encode('hello'),
        ),
        throwsA(
          isA<AgentServerException>()
              .having((e) => e.statusCode, 'statusCode', 422)
              .having(
                (e) => e.body,
                'body',
                contains('conversation workspace'),
              ),
        ),
      );
    });
  });

  test('sanitizeFileName strips traversal and separators', () {
    expect(sanitizeFileName('../../etc/passwd'), 'passwd');
    expect(sanitizeFileName(r'C:\temp\report.pdf'), 'report.pdf');
    expect(sanitizeFileName('..'), 'upload');
    expect(sanitizeFileName('diagram (1).png'), 'diagram (1).png');
  });

  group('sessionSocketUrl', () {
    test('uses ws for http and carries the session key', () {
      final url = _client((request) async => http.Response('{}', 200))
          .sessionSocketUrl('conv-1');

      expect(url.scheme, 'ws');
      expect(url.host, 'localhost');
      expect(url.port, 8000);
      expect(url.path, '/sockets/session/conv-1');
      expect(url.queryParameters['session_api_key'], 'secret');
    });

    test('uses wss for https', () {
      final url = _client(
        (request) async => http.Response('{}', 200),
        baseUrl: 'https://agent.example.com',
      ).sessionSocketUrl('conv-1');

      expect(url.scheme, 'wss');
      expect(url.path, '/sockets/session/conv-1');
    });
  });

  test('listConversations reads items and parses status', () async {
    final client = _client((request) async {
      expect(request.url.path, '/api/v1/app-conversations');
      return http.Response(
        jsonEncode({
          'items': [
            {
              'id': 'conv-1',
              'title': 'Fix uploads',
              'updated_at': '2026-12-31T10:00:00Z',
              'execution_status': 'RUNNING',
              'workspace': {'working_dir': 'workspace/project/conv-1'},
            },
          ],
        }),
        200,
      );
    });

    final conversations = await client.listConversations();

    expect(conversations.single.title, 'Fix uploads');
    expect(conversations.single.status, ExecutionStatus.running);
    expect(conversations.single.workspaceDir, 'workspace/project/conv-1');
  });
}
