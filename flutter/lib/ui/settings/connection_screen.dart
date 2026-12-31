import 'package:material_ui/material_ui.dart';
import 'package:shadcn_ui/shadcn_ui.dart';

import '../../app_controller.dart';
import '../../platform/host_bridge.dart';
import '../../theme/freehands_palette.dart';

/// Agent-server connection settings.
class ConnectionScreen extends StatefulWidget {
  const ConnectionScreen({
    super.key,
    required this.controller,
    required this.palette,
    this.initialBaseUrl = '',
    this.initialSessionKey = '',
  });

  final FreeHandsController controller;
  final FreeHandsPalette palette;
  final String initialBaseUrl;
  final String initialSessionKey;

  @override
  State<ConnectionScreen> createState() => _ConnectionScreenState();
}

class _ConnectionScreenState extends State<ConnectionScreen> {
  late final TextEditingController _baseUrl = TextEditingController(
    text: widget.initialBaseUrl,
  );
  late final TextEditingController _sessionKey = TextEditingController(
    text: widget.initialSessionKey,
  );

  @override
  void dispose() {
    _baseUrl.dispose();
    _sessionKey.dispose();
    super.dispose();
  }

  Future<void> _connect() async {
    widget.controller.connect(
      baseUrl: _baseUrl.text,
      sessionApiKey: _sessionKey.text.trim().isEmpty
          ? null
          : _sessionKey.text.trim(),
    );
    await widget.controller.refresh();
    if (!mounted) return;
    final error = widget.controller.error;
    ShadToaster.of(context).show(
      error == null
          ? const ShadToast(title: Text('Connected'))
          : ShadToast.destructive(
              title: const Text('Connection failed'),
              description: Text(error),
            ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final palette = widget.palette;
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Text(
          'Agent server',
          style: TextStyle(
            color: palette.stop(50),
            fontSize: 14,
            fontWeight: FontWeight.w600,
          ),
        ),
        const SizedBox(height: 4),
        Text(
          'Canvas talks to an agent-server over HTTP and a WebSocket. Point it '
          'at your local server or a remote one.',
          style: TextStyle(color: palette.stop(400), fontSize: 12),
        ),
        const SizedBox(height: 16),
        ShadInputFormField(
          label: const Text('Base URL'),
          controller: _baseUrl,
          placeholder: const Text('http://localhost:8000'),
        ),
        const SizedBox(height: 12),
        ShadInputFormField(
          label: const Text('Session API key'),
          controller: _sessionKey,
          obscureText: true,
          placeholder: const Text('optional'),
        ),
        const SizedBox(height: 16),
        Align(
          alignment: Alignment.centerLeft,
          child: ShadButton(onPressed: _connect, child: const Text('Connect')),
        ),
        if (HostBridge.canStartOnDeviceAgent) ...[
          const SizedBox(height: 28),
          _OnDeviceCard(palette: palette),
        ],
      ],
    );
  }
}

/// Entry point to the shell's native on-device agent.
///
/// That agent runs on the phone itself (local model, accessibility dispatcher,
/// live feed) instead of on an agent server, so it is a separate screen rather
/// than a backend the connection form can point at.
class _OnDeviceCard extends StatefulWidget {
  const _OnDeviceCard({required this.palette});

  final FreeHandsPalette palette;

  @override
  State<_OnDeviceCard> createState() => _OnDeviceCardState();
}

class _OnDeviceCardState extends State<_OnDeviceCard> {
  int? _budgetMb;

  @override
  void initState() {
    super.initState();
    HostBridge.onDeviceMemoryBudgetMb().then((budget) {
      if (mounted) setState(() => _budgetMb = budget);
    });
  }

  Future<void> _start() async {
    try {
      await HostBridge.startOnDeviceAgent();
    } catch (error) {
      if (!mounted) return;
      ShadToaster.of(context).show(
        ShadToast.destructive(
          title: const Text('Could not start the on-device agent'),
          description: Text('$error'),
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final palette = widget.palette;
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: palette.stop(800)),
        color: palette.stop(900).withValues(alpha: 0.4),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'On-device agent',
            style: TextStyle(
              color: palette.stop(50),
              fontSize: 14,
              fontWeight: FontWeight.w600,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            _budgetMb == null
                ? 'Runs the model, accessibility dispatcher and live feed on '
                      'this device. No agent server required.'
                : 'Runs the model, accessibility dispatcher and live feed on '
                      'this device, using up to $_budgetMb MB of RAM.',
            style: TextStyle(color: palette.stop(400), fontSize: 12),
          ),
          const SizedBox(height: 12),
          ShadButton.outline(
            onPressed: _start,
            child: const Text('Start on-device agent'),
          ),
        ],
      ),
    );
  }
}
