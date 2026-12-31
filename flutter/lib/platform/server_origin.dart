/// Resolves the agent-server URL the app boots with.
///
/// The same bundle is served by three hosts, and each knows the backend better
/// than the app does:
///
/// * Electron serves the UI from its own ingress proxy, which also proxies the
///   agent-server API, and passes `?server=<origin>` when it opens the window.
/// * A browser tab on the dev static server has no such hint, but its origin is
///   the ingress proxy as well.
/// * The Android WebView origin (`https://localhost`) is *not* a backend — the
///   user configures a remote agent-server in Settings — so the origin must not
///   be used there.
library;

const String fallbackBaseUrl = 'http://localhost:8000';

/// Value of `--dart-define=AGENT_SERVER_URL`, empty when not provided.
const String compileTimeBaseUrl = String.fromEnvironment('AGENT_SERVER_URL');

/// Priority: explicit shell hint, then the page origin (unless the shell is the
/// Android WebView), then the build-time default.
String resolveInitialBaseUrl({
  required Uri pageUri,
  required bool isNativeShell,
  String compileTimeUrl = compileTimeBaseUrl,
}) {
  final seeded = pageUri.queryParameters['server']?.trim();
  if (seeded != null && seeded.isNotEmpty) return seeded;

  final servedOverHttp =
      (pageUri.scheme == 'http' || pageUri.scheme == 'https') &&
      pageUri.host.isNotEmpty;
  if (servedOverHttp && !isNativeShell) {
    return '${pageUri.scheme}://${pageUri.authority}';
  }

  if (compileTimeUrl.trim().isNotEmpty) return compileTimeUrl.trim();
  return fallbackBaseUrl;
}
