import 'package:material_ui/material_ui.dart';

import 'app.dart';
import 'app_controller.dart';
import 'platform/host_bridge.dart';
import 'platform/server_origin.dart';

const _sessionApiKey = String.fromEnvironment('AGENT_SERVER_API_KEY');

void main() {
  final baseUrl = resolveInitialBaseUrl(
    pageUri: Uri.base,
    isNativeShell: HostBridge.isNativeShell,
  );
  final controller = FreeHandsController()
    ..connect(
      baseUrl: baseUrl,
      sessionApiKey: _sessionApiKey.isEmpty ? null : _sessionApiKey,
    );
  runApp(FreeHandsApp(controller: controller, baseUrl: baseUrl));
}
