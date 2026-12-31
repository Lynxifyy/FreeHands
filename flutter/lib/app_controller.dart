import 'package:material_ui/material_ui.dart';

import 'data/agent_server_client.dart';
import 'data/models.dart';
import 'theme/freehands_palette.dart';
import 'theme/palettes.dart';

/// App-wide state: which palette is active and what the conversation list holds.
///
/// One named owner for each concern: [palette] is written only by
/// [selectPalette], and [conversations] only by [refresh].
class FreeHandsController extends ChangeNotifier {
  FreeHandsController({AgentServerClient? client, String? themeId})
      : _palette = paletteById(themeId) {
    _client = client;
  }

  AgentServerClient? _client;
  FreeHandsPalette _palette;
  List<Conversation> _conversations = const [];
  bool _loading = false;
  String? _error;

  AgentServerClient? get client => _client;
  FreeHandsPalette get palette => _palette;
  List<Conversation> get conversations => _conversations;
  bool get loading => _loading;
  String? get error => _error;
  bool get hasBackend => _client != null;

  /// Points the app at an agent server. Called once at startup and again when
  /// the user edits the connection settings.
  void connect({required String baseUrl, String? sessionApiKey}) {
    _client?.close();
    _client = baseUrl.trim().isEmpty
        ? null
        : AgentServerClient(baseUrl: baseUrl, sessionApiKey: sessionApiKey);
    _error = null;
    notifyListeners();
  }

  void selectPalette(FreeHandsPalette palette) {
    if (palette.id == _palette.id) return;
    _palette = palette;
    notifyListeners();
  }

  Future<void> refresh() async {
    final client = _client;
    if (client == null) return;
    _loading = true;
    _error = null;
    notifyListeners();
    try {
      _conversations = await client.listConversations();
    } on AgentServerException catch (error) {
      _error = error.toString();
    } catch (error) {
      _error = 'Could not reach the agent server: $error';
    } finally {
      _loading = false;
      notifyListeners();
    }
  }

  @override
  void dispose() {
    _client?.close();
    super.dispose();
  }
}
