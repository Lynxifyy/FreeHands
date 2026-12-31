# FreeHands client (Flutter)

The shipping FreeHands UI. `shadcn_ui` widgets over the same agent-server REST
API and `/sockets/session/{id}` WebSocket the React app in `src/` talks to, so
either client can drive the same backend.

## Layout

| Path                      | Contents                                                                                                                                                                                                              |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lib/main.dart`           | Entry point: resolves the backend origin, opens the controller, hands off to `FreeHandsApp`.                                                                                                                          |
| `lib/app_controller.dart` | Conversation list, selection, send/stop, connection state.                                                                                                                                                            |
| `lib/platform/`           | Conditional imports for the host shell: `host_bridge.dart` (interface), `host_bridge_web.dart` (Capacitor `window.Capacitor`), `host_bridge_stub.dart` (VM/tests), `server_origin.dart` (`?server=` hint resolution). |
| `lib/ui/`                 | Screens: conversation list, chat transcript + composer, themes, connection settings.                                                                                                                                  |
| `lib/theme/`              | Palette and theme registry (backgrounds included).                                                                                                                                                                    |
| `lib/widgets/splash/`     | Animated boot screen.                                                                                                                                                                                                 |

## Build and run

```bash
npm run flutter:build     # flutter build web --release --no-web-resources-cdn
npm run flutter:test      # flutter test
npm run flutter:analyze   # dart analyze
```

`--no-web-resources-cdn` is not optional: without it the loader pulls CanvasKit
from `gstatic.com`, which the app's Content-Security-Policy blocks, and the page
stays blank. The build output lands in `flutter/build/web` and is what the
desktop and Android shells serve (`scripts/ui-dir.mjs` picks it up
automatically; `build/` remains the fallback).

## Host shells

- **Desktop**: `npm run build:desktop` builds Flutter first, then packages
  `flutter/build/web` as the app's `build/` directory. `electron/main.mjs` loads
  it from the local ingress origin and passes that origin as `?server=`.
- **Android**: `npm run android:sync` (or the `Android APK` workflow) builds
  Flutter and runs `npx cap sync android`, which copies the bundle into the
  WebView assets. Native plugins (on-device agent, in-app updater) are reached
  through `HostBridge`, which is a no-op outside the Capacitor shell.
