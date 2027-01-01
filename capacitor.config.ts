import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Android shell for the app.
 *
 * `webDir` is the React build (`npm run build:app`), the full product UI, which
 * `npx cap sync android` copies into the WebView. The Flutter port is not a
 * drop-in replacement yet, so it is opt-in: build it with
 * `npm run android:sync:flutter` (`webDir` = `flutter/build/web`) or point
 * `FREEHANDS_WEB_DIR` at any other bundle. The shell talks to a *remote*
 * agent-server the user configures in Settings. `server.androidScheme: "https"`
 * keeps the WebView origin secure so `crypto.subtle`, service workers and the
 * SPA router behave as they do in a browser tab.
 */
const config: CapacitorConfig = {
  appId: "dev.openhands.agentcanvas",
  appName: "FreeHands",
  webDir: process.env.FREEHANDS_WEB_DIR ?? "build",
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
