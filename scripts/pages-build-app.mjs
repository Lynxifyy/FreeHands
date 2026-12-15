/**
 * Assemble the GitHub Pages artifact: the marketing site plus the real Agent
 * Canvas bundle under `website/app/`.
 *
 * The SPA is built with `VITE_BASE_PATH` (set by the workflow from Pages'
 * `base_path`), so its assets resolve under `/<repo>/app/`. This script copies
 * that build in, drops the deep-link restorer next to it, and injects the
 * runtime cloud host the backend form prefills.
 */
import { cp, copyFile, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const buildRoot = path.resolve("build");
// `react-router build` moves `build/client/*` up into `build/` in its
// `buildEnd` hook, so the index lives at `build/index.html` for the normal
// build and at `build/client/index.html` only for the Vercel preset.
const buildDir = existsSync(path.join(buildRoot, "client", "index.html"))
  ? path.join(buildRoot, "client")
  : buildRoot;
const targetDir = path.resolve("website", "app");
const fallbackScript = path.resolve("website", "spa-fallback.js");

if (!existsSync(path.join(buildDir, "index.html"))) {
  console.error(
    `Missing ${path.join(buildDir, "index.html")}. Run \`npm run build:app\` first.`,
  );
  process.exit(1);
}

const cloudHost =
  (process.env.FREEHANDS_CLOUD_HOST || "").trim() ||
  "https://app.all-hands.dev";

await rm(targetDir, { recursive: true, force: true });
await cp(buildDir, targetDir, { recursive: true });
await copyFile(fallbackScript, path.join(targetDir, "spa-fallback.js"));

const indexPath = path.join(targetDir, "index.html");
const html = await readFile(indexPath, "utf8");
const injection = [
  `<script>window.__FREEHANDS_CLOUD_HOST__=${JSON.stringify(cloudHost)};</script>`,
  '<script src="./spa-fallback.js"></script>',
].join("\n");

if (!html.includes("</head>")) {
  console.error(
    "Built index.html has no </head>; cannot inject runtime config.",
  );
  process.exit(1);
}

await writeFile(indexPath, html.replace("</head>", `${injection}\n</head>`));
console.log(`Pages app assembled in ${targetDir} (cloud host: ${cloudHost})`);
