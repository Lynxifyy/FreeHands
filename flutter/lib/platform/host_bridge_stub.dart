/// Non-web targets: every shell that hosts this app today is a web host, so
/// the native capabilities are simply absent.
bool get isNativeShell => false;

bool get canStartOnDeviceAgent => false;

Future<void> startOnDeviceAgent() async {
  throw UnsupportedError('The on-device agent is only available in the app.');
}

Future<int?> onDeviceMemoryBudgetMb() async => null;
