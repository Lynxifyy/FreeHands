import React from "react";
import { PrismLight } from "react-syntax-highlighter";
import type { SyntaxHighlighterProps } from "react-syntax-highlighter";

type LanguageModule = { default: unknown };

// Grammars are imported on demand. Importing all of them up-front put every
// Prism grammar in the initial markdown chunk even though a conversation
// usually touches only a handful.
const LANGUAGE_LOADERS: Record<string, () => Promise<LanguageModule>> = {
  bash: () => import("react-syntax-highlighter/dist/esm/languages/prism/bash"),
  batch: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/batch"),
  c: () => import("react-syntax-highlighter/dist/esm/languages/prism/c"),
  clike: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/clike"),
  clojure: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/clojure"),
  cpp: () => import("react-syntax-highlighter/dist/esm/languages/prism/cpp"),
  csharp: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/csharp"),
  css: () => import("react-syntax-highlighter/dist/esm/languages/prism/css"),
  dart: () => import("react-syntax-highlighter/dist/esm/languages/prism/dart"),
  diff: () => import("react-syntax-highlighter/dist/esm/languages/prism/diff"),
  docker: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/docker"),
  elixir: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/elixir"),
  erlang: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/erlang"),
  fsharp: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/fsharp"),
  go: () => import("react-syntax-highlighter/dist/esm/languages/prism/go"),
  graphql: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/graphql"),
  groovy: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/groovy"),
  haskell: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/haskell"),
  hcl: () => import("react-syntax-highlighter/dist/esm/languages/prism/hcl"),
  http: () => import("react-syntax-highlighter/dist/esm/languages/prism/http"),
  ini: () => import("react-syntax-highlighter/dist/esm/languages/prism/ini"),
  java: () => import("react-syntax-highlighter/dist/esm/languages/prism/java"),
  javascript: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/javascript"),
  json: () => import("react-syntax-highlighter/dist/esm/languages/prism/json"),
  json5: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/json5"),
  jsx: () => import("react-syntax-highlighter/dist/esm/languages/prism/jsx"),
  julia: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/julia"),
  kotlin: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/kotlin"),
  less: () => import("react-syntax-highlighter/dist/esm/languages/prism/less"),
  lua: () => import("react-syntax-highlighter/dist/esm/languages/prism/lua"),
  makefile: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/makefile"),
  markdown: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/markdown"),
  markup: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/markup"),
  matlab: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/matlab"),
  nginx: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/nginx"),
  nix: () => import("react-syntax-highlighter/dist/esm/languages/prism/nix"),
  objectivec: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/objectivec"),
  ocaml: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/ocaml"),
  perl: () => import("react-syntax-highlighter/dist/esm/languages/prism/perl"),
  php: () => import("react-syntax-highlighter/dist/esm/languages/prism/php"),
  powershell: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/powershell"),
  properties: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/properties"),
  protobuf: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/protobuf"),
  python: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/python"),
  r: () => import("react-syntax-highlighter/dist/esm/languages/prism/r"),
  regex: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/regex"),
  ruby: () => import("react-syntax-highlighter/dist/esm/languages/prism/ruby"),
  rust: () => import("react-syntax-highlighter/dist/esm/languages/prism/rust"),
  sass: () => import("react-syntax-highlighter/dist/esm/languages/prism/sass"),
  scala: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/scala"),
  scss: () => import("react-syntax-highlighter/dist/esm/languages/prism/scss"),
  "shell-session": () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/shell-session"),
  solidity: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/solidity"),
  sql: () => import("react-syntax-highlighter/dist/esm/languages/prism/sql"),
  swift: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/swift"),
  toml: () => import("react-syntax-highlighter/dist/esm/languages/prism/toml"),
  tsx: () => import("react-syntax-highlighter/dist/esm/languages/prism/tsx"),
  typescript: () =>
    import("react-syntax-highlighter/dist/esm/languages/prism/typescript"),
  yaml: () => import("react-syntax-highlighter/dist/esm/languages/prism/yaml"),
};

// A grammar can only extend a language that is already registered, so load
// its prerequisites first.
const LANGUAGE_DEPENDENCIES: Record<string, string[]> = {
  c: ["clike"],
  cpp: ["c"],
  csharp: ["clike"],
  dart: ["clike"],
  fsharp: ["clike"],
  groovy: ["clike"],
  java: ["clike"],
  javascript: ["clike"],
  json5: ["json"],
  jsx: ["markup", "javascript"],
  kotlin: ["clike"],
  less: ["css"],
  markdown: ["markup"],
  objectivec: ["c"],
  php: ["markup"],
  ruby: ["clike"],
  sass: ["css"],
  scala: ["java"],
  scss: ["css"],
  solidity: ["clike"],
  swift: ["clike"],
  tsx: ["jsx", "typescript"],
  typescript: ["javascript"],
};

const LANGUAGE_ALIASES: Record<string, string> = {
  "c++": "cpp",
  "c#": "csharp",
  "f#": "fsharp",
  cc: "cpp",
  console: "shell-session",
  cxx: "cpp",
  erl: "erlang",
  ex: "elixir",
  exs: "elixir",
  fs: "fsharp",
  fsx: "fsharp",
  hs: "haskell",
  htm: "markup",
  html: "markup",
  js: "javascript",
  jsonc: "json5",
  jsx: "jsx",
  md: "markdown",
  ml: "ocaml",
  mli: "ocaml",
  ps: "powershell",
  ps1: "powershell",
  py: "python",
  rb: "ruby",
  rs: "rust",
  sh: "bash",
  shell: "bash",
  terraform: "hcl",
  tf: "hcl",
  ts: "typescript",
  xml: "markup",
  yml: "yaml",
  zsh: "bash",
};

const EXTRA_ALIASES: Record<string, string[]> = {
  cpp: ["c++", "cxx", "cc"],
  elixir: ["ex", "exs"],
  erlang: ["erl"],
  fsharp: ["fs", "fsx"],
  hcl: ["terraform", "tf"],
  haskell: ["hs"],
  julia: ["jl"],
  ocaml: ["ml", "mli"],
  powershell: ["ps", "ps1"],
  rust: ["rs"],
  "shell-session": ["console"],
};

const registered = new Set<string>();
const pending = new Map<string, Promise<void>>();

function canonicalLanguage(language: string | undefined): string | null {
  if (!language) return null;
  const normalized = language.trim().toLowerCase();
  if (!normalized) return null;
  return LANGUAGE_ALIASES[normalized] ?? normalized;
}

function register(name: string, language: unknown): void {
  if (registered.has(name)) return;
  PrismLight.registerLanguage(name, language);
  const declared = (language as { aliases?: unknown }).aliases;
  if (Array.isArray(declared) && declared.length > 0) {
    PrismLight.alias(name, declared as string[]);
  }
  const extra = EXTRA_ALIASES[name];
  if (extra) PrismLight.alias(name, extra);
  registered.add(name);
}

async function loadOne(name: string): Promise<void> {
  if (registered.has(name)) return;
  const existing = pending.get(name);
  if (existing) return existing;
  const loader = LANGUAGE_LOADERS[name];
  if (!loader) return;
  const task = (async () => {
    for (const dependency of LANGUAGE_DEPENDENCIES[name] ?? []) {
      await loadOne(dependency);
    }
    const module = await loader();
    register(name, module.default);
  })().finally(() => pending.delete(name));
  pending.set(name, task);
  return task;
}

/** Load and register one grammar. Resolves immediately for unknown languages. */
export function ensureSyntaxLanguage(
  language: string | undefined,
): Promise<void> {
  const name = canonicalLanguage(language);
  return name ? loadOne(name) : Promise.resolve();
}

/**
 * Drop-in replacement for PrismLight that loads the requested grammar on
 * demand. The first paint shows unhighlighted code and the component
 * re-renders once the grammar is registered.
 */
export function SyntaxHighlighter({
  language,
  ...props
}: SyntaxHighlighterProps) {
  const canonical = canonicalLanguage(language);
  const [ready, setReady] = React.useState(
    () => canonical === null || registered.has(canonical),
  );

  React.useEffect(() => {
    let active = true;
    setReady(canonical === null || registered.has(canonical));
    if (!canonical) return undefined;
    void ensureSyntaxLanguage(canonical).then(() => {
      if (active) setReady(true);
    });
    return () => {
      active = false;
    };
  }, [canonical]);

  return (
    <PrismLight
      {...props}
      language={ready ? language : "text"}
      data-syntax-language={canonical ?? undefined}
    />
  );
}
