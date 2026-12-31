/**
 * Which static frontend the stack serves.
 *
 * The Flutter app (`npm run flutter:build` → `flutter/build/web`) is the
 * shipping UI; the React build (`build/`) stays as the fallback so a checkout
 * that never built Flutter still runs. Flutter emits `flutter_bootstrap.js`,
 * which the React build does not, so the bundle identifies itself.
 *
 * `FREEHANDS_UI_DIR` overrides both, for serving any other static bundle.
 */
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

const FLUTTER_BUNDLE_MARKER = "flutter_bootstrap.js";

export function isFlutterBundle(dir) {
  return existsSync(join(dir, FLUTTER_BUNDLE_MARKER));
}

export function resolveStaticUiDir(projectRoot, { allowFlutter = true } = {}) {
  const override = process.env.FREEHANDS_UI_DIR?.trim();
  if (override) {
    return resolve(override);
  }
  if (allowFlutter) {
    const flutterDir = join(projectRoot, "flutter", "build", "web");
    if (isFlutterBundle(flutterDir)) {
      return flutterDir;
    }
  }
  return join(projectRoot, "build");
}
