import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Android shell for the Flutter build of the app.
 *
 * `webDir` points at the Flutter web output (`npm run flutter:build`), which
 * `npx cap sync android` copies into the WebView. The shell is the same thin
 * container as before: it talks to a *remote* agent-server the user configures
 * in Settings, and the native plugins it registers (on-device agent, in-app
 * updater) are reached from Dart through `window.Capacitor` (see
 * `flutter/lib/platform/host_bridge_web.dart`). `server.androidScheme: "https"` keeps the WebView
 * origin secure so `crypto.subtle`, service workers and the SPA router behave
 * as they do in a browser tab. OAuth/LLM flows that leave the app use the
 * system browser instead of navigating this WebView.
 */
const config: CapacitorConfig = {
  appId: "dev.openhands.agentcanvas",
  appName: "FreeHands",
  webDir: "flutter/build/web",
  android: {
    // The app origin is https://localhost; never downgrade it to http.
    allowMixedContent: false,
  },
  server: {
    // A secure, stable origin (https://localhost) so crypto.subtle, storage
    // and the SPA router behave exactly as they do in a browser tab.
    androidScheme: "https",
  },
};

export default config;
