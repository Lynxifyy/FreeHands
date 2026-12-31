import 'package:material_ui/material_ui.dart';

import 'app.dart';
import 'app_controller.dart';

/// Default backend for a local development agent server, matching the port the
/// dev launchers in this repository use.
const _defaultBaseUrl = String.fromEnvironment(
  'AGENT_SERVER_URL',
  defaultValue: 'http://localhost:8000',
);

const _sessionApiKey = String.fromEnvironment('AGENT_SERVER_API_KEY');

void main() {
  final controller = FreeHandsController()
    ..connect(
      baseUrl: _defaultBaseUrl,
      sessionApiKey: _sessionApiKey.isEmpty ? null : _sessionApiKey,
    );
  runApp(FreeHandsApp(controller: controller, baseUrl: _defaultBaseUrl));
}
