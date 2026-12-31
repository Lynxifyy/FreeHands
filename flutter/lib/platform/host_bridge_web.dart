import 'dart:js_interop';
import 'dart:js_interop_unsafe';

/// Web implementation: talks to the Capacitor plugins the Android shell
/// registers (`FreeHandsOnDevice`, see `android/.../FreeHandsOnDevicePlugin.kt`).
///
/// The plugin lives on `window.Capacitor.Plugins`, which is the same surface the
/// React build used, so both frontends drive one native implementation.

JSObject? get _capacitor {
  final capacitor = globalContext['Capacitor'];
  return capacitor.isA<JSObject>() ? capacitor as JSObject : null;
}

JSObject? get _onDevicePlugin {
  final plugins = _capacitor?['Plugins'];
  if (plugins == null || !plugins.isA<JSObject>()) return null;
  final plugin = (plugins as JSObject)['FreeHandsOnDevice'];
  return plugin.isA<JSObject>() ? plugin as JSObject : null;
}

bool get isNativeShell => _capacitor != null;

bool get canStartOnDeviceAgent => _onDevicePlugin != null;

Future<JSAny?> _call(JSObject plugin, String name) async {
  final method = plugin[name];
  if (method == null || !method.isA<JSFunction>()) {
    throw UnsupportedError('The app does not expose $name.');
  }
  final result = (method as JSFunction).callAsFunction();
  return result.isA<JSPromise<JSAny?>>()
      ? await (result as JSPromise<JSAny?>).toDart
      : result;
}

Future<void> startOnDeviceAgent() async {
  final plugin = _onDevicePlugin;
  if (plugin == null) {
    throw UnsupportedError('The on-device agent is not available here.');
  }
  await _call(plugin, 'start');
}

Future<int?> onDeviceMemoryBudgetMb() async {
  final plugin = _onDevicePlugin;
  if (plugin == null) return null;
  final result = await _call(plugin, 'getMemoryBudgetMb');
  if (result == null || !result.isA<JSObject>()) return null;
  final budget = (result as JSObject)['budgetMb'];
  return budget.isA<JSNumber>() ? (budget as JSNumber).toDartInt : null;
}
