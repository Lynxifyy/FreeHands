import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  isFlutterBundle,
  resolveStaticUiDir,
  wantsFlutterUi,
} from "../../scripts/ui-dir.mjs";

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
  const originalUi = process.env.FREEHANDS_UI;

  afterEach(() => {
    for (const [key, value] of [
      ["FREEHANDS_UI_DIR", originalOverride],
      ["FREEHANDS_UI", originalUi],
    ] as const) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it("keeps the full React app as the default even when Flutter was built", () => {
    const root = makeProject();
    const reactDir = buildReact(root);
    buildFlutter(root);

    expect(resolveStaticUiDir(root)).toBe(reactDir);
  });

  it("serves the Flutter build when FREEHANDS_UI asks for it", () => {
    const root = makeProject();
    buildReact(root);
    const flutterDir = buildFlutter(root);
    process.env.FREEHANDS_UI = "flutter";

    expect(isFlutterBundle(flutterDir)).toBe(true);
    expect(resolveStaticUiDir(root)).toBe(flutterDir);
  });

  it("falls back to the React build when Flutter was never built", () => {
    const root = makeProject();
    const reactDir = buildReact(root);
    process.env.FREEHANDS_UI = "flutter";

    expect(resolveStaticUiDir(root)).toBe(reactDir);
  });

  it("only treats an explicit flutter request as opting in", () => {
    expect(wantsFlutterUi({ FREEHANDS_UI: "flutter" })).toBe(true);
    expect(wantsFlutterUi({ FREEHANDS_UI: " Flutter " })).toBe(true);
    expect(wantsFlutterUi({ FREEHANDS_UI: "" })).toBe(false);
    expect(wantsFlutterUi({})).toBe(false);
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
