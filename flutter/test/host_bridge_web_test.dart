@TestOn('browser')
library;

import 'dart:js_interop';
import 'dart:js_interop_unsafe';

import 'package:flutter_test/flutter_test.dart';
import 'package:freehands/platform/host_bridge.dart';

void main() {
  tearDown(() => globalContext['Capacitor'] = null);

  test('reports no native shell in a plain browser tab', () {
    expect(HostBridge.isNativeShell, isFalse);
    expect(HostBridge.canStartOnDeviceAgent, isFalse);
  });

  test(
    'drives the Capacitor on-device plugin when the shell provides it',
    () async {
      final calls = <String>[];
      final plugin = JSObject();
      plugin['start'] = (() {
        calls.add('start');
        return 'ok'.toJS;
      }).toJS;
      plugin['getMemoryBudgetMb'] = (() {
        calls.add('budget');
        final result = JSObject();
        result['budgetMb'] = 2048.toJS;
        return result;
      }).toJS;
      final plugins = JSObject();
      plugins['FreeHandsOnDevice'] = plugin;
      final capacitor = JSObject();
      capacitor['Plugins'] = plugins;
      globalContext['Capacitor'] = capacitor;

      expect(HostBridge.isNativeShell, isTrue);
      expect(HostBridge.canStartOnDeviceAgent, isTrue);

      await HostBridge.startOnDeviceAgent();
      expect(await HostBridge.onDeviceMemoryBudgetMb(), 2048);
      expect(calls, ['start', 'budget']);
    },
  );

  test('surfaces a rejected start as an error the UI can show', () async {
    JSAny? reject() => throw Exception('no capture permission');
    final plugin = JSObject();
    plugin['start'] = reject.toJS;
    final plugins = JSObject();
    plugins['FreeHandsOnDevice'] = plugin;
    final capacitor = JSObject();
    capacitor['Plugins'] = plugins;
    globalContext['Capacitor'] = capacitor;

    await expectLater(
      HostBridge.startOnDeviceAgent(),
      throwsA(isA<Exception>()),
    );
  });
}
