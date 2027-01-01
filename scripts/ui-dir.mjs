/**
 * Which static frontend the stack serves.
 *
 * The React app (`npm run build:app` → `build/`) is the shipping UI: it carries
 * the whole product surface. The Flutter app (`npm run flutter:build` →
 * `flutter/build/web`) is a port in progress and is served only when asked for
 * explicitly, so building it can never silently replace the real UI:
 *
 *   FREEHANDS_UI=flutter npm run dev
 *
 * Flutter emits `flutter_bootstrap.js`, which the React build does not, so the
 * bundle identifies itself. `FREEHANDS_UI_DIR` overrides both, for serving any
 * other static bundle.
 */
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

const FLUTTER_BUNDLE_MARKER = "flutter_bootstrap.js";

export function isFlutterBundle(dir) {
  return existsSync(join(dir, FLUTTER_BUNDLE_MARKER));
}

export function wantsFlutterUi(env = process.env) {
  return env.FREEHANDS_UI?.trim().toLowerCase() === "flutter";
}

export function resolveStaticUiDir(projectRoot, { allowFlutter = false } = {}) {
  const override = process.env.FREEHANDS_UI_DIR?.trim();
  if (override) {
    return resolve(override);
  }
  if (allowFlutter || wantsFlutterUi()) {
    const flutterDir = join(projectRoot, "flutter", "build", "web");
    if (isFlutterBundle(flutterDir)) {
      return flutterDir;
    }
  }
  return join(projectRoot, "build");
}
