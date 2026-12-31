import 'package:flutter_test/flutter_test.dart';
import 'package:freehands/platform/server_origin.dart';

void main() {
  group('resolveInitialBaseUrl', () {
    test('prefers the hint the shell passes when it opens the window', () {
      expect(
        resolveInitialBaseUrl(
          pageUri: Uri.parse(
            'http://localhost:4123/?server=http%3A%2F%2Fbox:9000',
          ),
          isNativeShell: false,
        ),
        'http://box:9000',
      );
    });

    test('uses the origin the page is served from in a desktop shell', () {
      expect(
        resolveInitialBaseUrl(
          pageUri: Uri.parse('http://localhost:4123/'),
          isNativeShell: false,
        ),
        'http://localhost:4123',
      );
    });

    test('never treats the Android WebView origin as a backend', () {
      expect(
        resolveInitialBaseUrl(
          pageUri: Uri.parse('https://localhost/'),
          isNativeShell: true,
          compileTimeUrl: 'https://agent.example.com',
        ),
        'https://agent.example.com',
      );
    });

    test('falls back to the local dev server when nothing is known', () {
      expect(
        resolveInitialBaseUrl(
          pageUri: Uri.parse('file:///index.html'),
          isNativeShell: true,
          compileTimeUrl: '  ',
        ),
        fallbackBaseUrl,
      );
    });
  });
}
