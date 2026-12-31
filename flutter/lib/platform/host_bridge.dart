import 'host_bridge_stub.dart'
    if (dart.library.js_interop) 'host_bridge_web.dart'
    as impl;

/// Capabilities the host shell provides, if any.
///
/// The same web bundle runs in a browser tab, in the Android WebView (Capacitor)
/// and in Electron. Only the Android shell has a native on-device agent, so the
/// UI asks here instead of guessing from the platform.
abstract final class HostBridge {
  /// True inside a Capacitor WebView.
  static bool get isNativeShell => impl.isNativeShell;

  /// True when the shell registers the native on-device agent plugin.
  static bool get canStartOnDeviceAgent => impl.canStartOnDeviceAgent;

  /// Opens the native on-device agent screen.
  static Future<void> startOnDeviceAgent() => impl.startOnDeviceAgent();

  /// RAM the native stack may use on this device, in MB.
  static Future<int?> onDeviceMemoryBudgetMb() => impl.onDeviceMemoryBudgetMb();
}
