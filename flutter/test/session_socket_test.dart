import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:freehands/data/session_socket.dart';

void main() {
  group('parseFrame', () {
    test('extracts a message from an envelope frame', () {
      final frame = jsonEncode({
        'kind': 'event',
        'event': {
          'id': 'evt-1',
          'kind': 'MessageEvent',
          'source': 'agent',
          'message': {'content': 'Uploading the file now.'},
          'timestamp': '2026-12-31T10:00:00Z',
        },
      });

      final event = parseFrame(frame);

      expect(event, isNotNull);
      expect(event!.text, 'Uploading the file now.');
      expect(event.isAgent, isTrue);
    });

    test('drops non-message frames', () {
      expect(
        parseFrame(jsonEncode({'kind': 'stream-progress', 'delta': 'Up'})),
        isNull,
      );
      expect(parseFrame(jsonEncode({'kind': 'heartbeat'})), isNull);
    });

    test('drops malformed frames instead of throwing', () {
      expect(parseFrame('not json'), isNull);
      expect(parseFrame('[]'), isNull);
    });
  });
}
