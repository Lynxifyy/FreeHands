import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { isFlutterBundle, resolveStaticUiDir } from "../../scripts/ui-dir.mjs";

function makeProject() {
  return mkdtempSync(join(tmpdir(), "freehands-ui-dir-"));
}

function buildFlutter(root: string) {
  const dir = join(root, "flutter", "build", "web");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "flutter_bootstrap.js"), "// flutter\n");
  return dir;
}

function buildReact(root: string) {
  const dir = join(root, "build");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), "<!doctype html>");
  return dir;
}

describe("resolveStaticUiDir", () => {
  const originalOverride = process.env.FREEHANDS_UI_DIR;

  afterEach(() => {
    if (originalOverride === undefined) {
      delete process.env.FREEHANDS_UI_DIR;
    } else {
      process.env.FREEHANDS_UI_DIR = originalOverride;
    }
  });

  it("serves the Flutter build when it exists", () => {
    const root = makeProject();
    buildReact(root);
    const flutterDir = buildFlutter(root);

    expect(isFlutterBundle(flutterDir)).toBe(true);
    expect(resolveStaticUiDir(root)).toBe(flutterDir);
  });

  it("falls back to the React build when Flutter was never built", () => {
    const root = makeProject();
    const reactDir = buildReact(root);

    expect(resolveStaticUiDir(root)).toBe(reactDir);
  });

  it("ignores the Flutter build when the caller asks for the packaged layout", () => {
    const root = makeProject();
    buildFlutter(root);
    const reactDir = buildReact(root);

    expect(resolveStaticUiDir(root, { allowFlutter: false })).toBe(reactDir);
  });

  it("honours FREEHANDS_UI_DIR over any built bundle", () => {
    const root = makeProject();
    buildFlutter(root);
    buildReact(root);
    const custom = join(root, "custom-ui");
    mkdirSync(custom);
    process.env.FREEHANDS_UI_DIR = custom;

    expect(resolveStaticUiDir(root)).toBe(custom);
  });

  it("does not mistake a React bundle for a Flutter one", () => {
    const root = makeProject();
    expect(isFlutterBundle(buildReact(root))).toBe(false);
  });
});
