/**
 * Static analyzers behind `code_critique`. Each analyzer is pure and returns
 * findings in source order; the tool never executes or fetches anything.
 *
 * Findings are deliberately conservative — a false "won't work" is worse than
 * a missed nit — so each rule only fires on a pattern that is unambiguously
 * broken or unambiguously incomplete.
 */

import type { CritiqueIssue } from "../types";

export interface AnalyzeInput {
  path: string;
  content: string;
  language: string;
}

// Tags that never need a closing tag in HTML.
const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

function lineOf(content: string, index: number): number {
  return content.slice(0, index).split("\n").length;
}

const TODO_PATTERN =
  /\b(TODO|FIXME|XXX)\b(?![A-Za-z])|(?:^|[^\w])(?:not implemented|unimplemented)\b/i;

function analyzeCompleteness(input: AnalyzeInput): CritiqueIssue[] {
  const issues: CritiqueIssue[] = [];
  input.content.split("\n").forEach((text, index) => {
    // `placeholder="..."` is a real HTML attribute, not an unfinished stub.
    const scannable = text.replace(
      /\bplaceholder\s*=\s*("[^"]*"|'[^']*')/gi,
      "",
    );
    if (TODO_PATTERN.test(scannable)) {
      issues.push({
        rule: "generic/todo",
        severity: "info",
        category: "completeness",
        message: `Marker left in code: ${text.trim()}`,
        line: index + 1,
        hint: "Implement it or remove the marker before finishing.",
      });
    }
  });

  if (
    /\bthrow\s+new\s+\w*Error\(\s*['"][^'"]*not implemented/i.test(
      input.content,
    )
  ) {
    issues.push({
      rule: "generic/not-implemented",
      severity: "warning",
      category: "completeness",
      message: "Function throws a not-implemented error.",
      hint: "Provide a real implementation before declaring the task done.",
    });
  }

  if (/:\s*\n[ \t]*pass\b/.test(input.content)) {
    issues.push({
      rule: "generic/empty-body",
      severity: "warning",
      category: "completeness",
      message: "Function body is only `pass`.",
      hint: "Implement the body or remove the function.",
    });
  }

  return issues;
}

function analyzeHtml(input: AnalyzeInput): CritiqueIssue[] {
  const issues: CritiqueIssue[] = [];
  const stack: { tag: string; index: number }[] = [];
  const tagPattern = /<\/?([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*?(\/?)>/g;
  // Tags inside <script>, <style> and comments are text, not structure. Mask
  // them with spaces so offsets (and therefore reported lines) stay stable.
  const masked = input.content
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (m) => " ".repeat(m.length))
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, (m) => " ".repeat(m.length))
    .replace(/<!--[\s\S]*?-->/g, (m) => " ".repeat(m.length));

  let match: RegExpExecArray | null;
  while ((match = tagPattern.exec(masked)) !== null) {
    const [raw, tag, selfClosing] = match;
    const name = tag.toLowerCase();
    if (raw.startsWith("</")) {
      const open = stack.pop();
      if (!open) {
        issues.push({
          rule: "html/unexpected-close-tag",
          severity: "error",
          category: "structure",
          message: `Closing </${name}> has no matching opening tag.`,
          line: lineOf(input.content, match.index),
          hint: `Remove the stray </${name}> or add its opening tag.`,
        });
      } else if (open.tag !== name) {
        issues.push({
          rule: "html/mismatched-tag",
          severity: "error",
          category: "structure",
          message: `</${name}> closes <${open.tag}> instead.`,
          line: lineOf(input.content, match.index),
          hint: `Close <${open.tag}> before <${name}>.`,
        });
      }
      continue;
    }

    if (selfClosing || VOID_TAGS.has(name)) continue;
    stack.push({ tag: name, index: match.index });
  }

  for (const open of stack) {
    issues.push({
      rule: "html/unclosed-tag",
      severity: "error",
      category: "structure",
      message: `<${open.tag}> is never closed.`,
      line: lineOf(input.content, open.index),
      hint: `Add the matching </${open.tag}>.`,
    });
  }

  const imgPattern = /<img\b([^>]*)>/gi;
  while ((match = imgPattern.exec(input.content)) !== null) {
    const attributes = match[1];
    if (!/\balt\s*=/.test(attributes)) {
      issues.push({
        rule: "html/img-alt",
        severity: "warning",
        category: "accessibility",
        message: "Image has no alt attribute.",
        line: lineOf(input.content, match.index),
        hint: 'Add alt="…" describing the image, or alt="" if decorative.',
      });
    }
  }

  const buttonPattern = /<button\b[^>]*>([\s\S]*?)<\/button>/gi;
  while ((match = buttonPattern.exec(input.content)) !== null) {
    const inner = match[1].replace(/<!--[\s\S]*?-->/g, "").trim();
    const hasIconOnlyAria = /\baria-label\s*=\s*["'][^"']+["']/.test(match[0]);
    if (inner.length === 0 && !hasIconOnlyAria) {
      issues.push({
        rule: "html/empty-button",
        severity: "warning",
        category: "accessibility",
        message: "Button has no accessible name.",
        line: lineOf(input.content, match.index),
        hint: "Add visible text or an aria-label.",
      });
    }
  }

  return issues;
}

function analyzeXml(input: AnalyzeInput): CritiqueIssue[] {
  const issues: CritiqueIssue[] = [];

  const parsed = new DOMParser().parseFromString(
    input.content,
    "application/xml",
  );
  if (parsed.querySelector("parsererror")) {
    issues.push({
      rule: "xml/not-well-formed",
      severity: "error",
      category: "syntax",
      message: "XML is not well-formed.",
      hint: "Fix the reported parse error; malformed layouts fail the build.",
    });
    return issues;
  }

  const isAndroidLayout = /xmlns:android=/.test(input.content);
  if (!isAndroidLayout) return issues;

  const all = parsed.getElementsByTagName("*");
  for (let i = 0; i < all.length; i += 1) {
    const element = all[i];
    const tag = element.tagName;
    if (tag === "include" || tag === "merge" || tag === "requestFocus")
      continue;

    const width = element.getAttribute("android:layout_width");
    const height = element.getAttribute("android:layout_height");
    const line = lineOf(input.content, input.content.indexOf(`<${tag}`));
    if (!width) {
      issues.push({
        rule: "xml/missing-layout-width",
        severity: "warning",
        category: "structure",
        message: `<${tag}> is missing android:layout_width.`,
        line,
        hint: 'Add android:layout_width="wrap_content" or "match_parent".',
      });
    }
    if (!height) {
      issues.push({
        rule: "xml/missing-layout-height",
        severity: "warning",
        category: "structure",
        message: `<${tag}> is missing android:layout_height.`,
        line,
        hint: 'Add android:layout_height="wrap_content" or "match_parent".',
      });
    }
  }

  return issues;
}

function stripKotlinStringsAndComments(content: string): string {
  return content
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ")
    .replace(/"""[\s\S]*?"""/g, '""')
    .replace(/"(?:[^"\\]|\\.)*"/g, '""');
}

function countChar(text: string, char: string): number {
  let count = 0;
  for (const candidate of text) if (candidate === char) count += 1;
  return count;
}

/** Source between `openIndex`'s brace and its matching close, or the rest. */
function extractBraceBody(content: string, openIndex: number): string {
  let depth = 0;
  for (let i = openIndex; i < content.length; i += 1) {
    if (content[i] === "{") depth += 1;
    else if (content[i] === "}") {
      depth -= 1;
      if (depth === 0) return content.slice(openIndex + 1, i);
    }
  }
  return content.slice(openIndex + 1);
}

function analyzeKotlin(input: AnalyzeInput): CritiqueIssue[] {
  const issues: CritiqueIssue[] = [];
  const code = stripKotlinStringsAndComments(input.content);

  for (const [open, close, label] of [
    ["{", "}", "braces"],
    ["(", ")", "parentheses"],
  ] as const) {
    if (countChar(code, open) !== countChar(code, close)) {
      issues.push({
        rule: "kotlin/unbalanced-delimiters",
        severity: "error",
        category: "syntax",
        message: `Unbalanced ${label} in Kotlin source.`,
        hint: `Every '${open}' needs a matching '${close}'.`,
      });
    }
  }

  const usesCompose = /@Composable|setContent\s*\{/.test(input.content);
  const usesComposeImport =
    /^import\s+(?:androidx|org\.jetbrains)\.compose\./m.test(input.content);
  if (usesCompose && !usesComposeImport) {
    issues.push({
      rule: "kotlin/missing-compose-import",
      severity: "error",
      category: "syntax",
      message: "Compose UI is used without importing androidx.compose.",
      hint: "Add the androidx.compose imports the file references.",
    });
  }

  // A composable call inside a function with no @Composable annotation and no
  // composable context will not compile.
  const composableCall =
    /\b(Column|Row|Box|Text|Button|LazyColumn|LazyRow|Scaffold|Card|Surface)\s*\(/;
  const functionPattern =
    /\bfun\s+\w+[^({]*\([^)]*\)\s*(?::\s*[\w<>.?]+)?\s*\{/g;
  let match: RegExpExecArray | null;
  while ((match = functionPattern.exec(input.content)) !== null) {
    // Only the annotation lines immediately above the function count: a
    // single @Composable at the top of the file must not exempt every later
    // function.
    const before = input.content.slice(0, match.index);
    const annotationBlock =
      /(?:^|\n)((?:[ \t]*@[\w.]+(?:\([^)]*\))?[ \t]*\r?\n\s*)+)$/.exec(before);
    const hasAnnotation = /@Composable\b/.test(annotationBlock?.[1] ?? "");
    const openBrace = match.index + match[0].lastIndexOf("{");
    const body = extractBraceBody(input.content, openBrace);
    if (!hasAnnotation && composableCall.test(body)) {
      issues.push({
        rule: "kotlin/composable-without-annotation",
        severity: "error",
        category: "syntax",
        message: "Composable UI is used in a function not marked @Composable.",
        line: lineOf(input.content, match.index),
        hint: "Annotate the function with @Composable.",
      });
    }
  }

  if (/\bTODO\(/.test(input.content)) {
    issues.push({
      rule: "kotlin/todo-call",
      severity: "info",
      category: "completeness",
      message: "Kotlin TODO() call left in source.",
      hint: "Replace TODO() with a real implementation.",
    });
  }

  return issues;
}

const HASH_COMMENT_LANGUAGES = new Set([
  "python",
  "shell",
  "ruby",
  "perl",
  "yaml",
  "toml",
  "r",
]);

/** Blank out comments and string literals so delimiter counts are meaningful. */
function stripCodeStringsAndComments(
  content: string,
  language: string,
): string {
  let text = content.replace(/\/\*[\s\S]*?\*\//g, " ");
  if (HASH_COMMENT_LANGUAGES.has(language)) {
    text = text.replace(/(^|[^:"'])#[^\n]*/g, "$1 ");
  } else {
    text = text.replace(/\/\/[^\n]*/g, " ");
  }
  return text
    .replace(/"""[\s\S]*?"""/g, '""')
    .replace(/'''[\s\S]*?'''/g, "''")
    .replace(/`(?:[^`\\]|\\.)*`/g, "``")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''");
}

/** Languages whose syntax is delimiter-structured (braces / parens / brackets). */
const DELIMITER_LANGUAGES = new Set([
  "typescript",
  "javascript",
  "java",
  "c",
  "cpp",
  "csharp",
  "go",
  "rust",
  "php",
  "ruby",
  "swift",
  "css",
  "dart",
  "scala",
  "groovy",
  "lua",
  "luau",
  "sql",
  "vue",
  "svelte",
  "shell",
  "perl",
  "r",
]);

/**
 * Balance check shared by every delimiter-structured language. This is the
 * generic "that won't even parse" gate: an unmatched brace, parenthesis or
 * bracket is always a real error, so it is safe to report without knowing the
 * language's full grammar.
 */
function analyzeDelimiters(input: AnalyzeInput): CritiqueIssue[] {
  const code = stripCodeStringsAndComments(input.content, input.language);
  const issues: CritiqueIssue[] = [];
  for (const [open, close, label] of [
    ["{", "}", "braces"],
    ["(", ")", "parentheses"],
    ["[", "]", "brackets"],
  ] as const) {
    const opened = countChar(code, open);
    const closed = countChar(code, close);
    if (opened !== closed) {
      issues.push({
        rule: `${input.language}/unbalanced-delimiters`,
        severity: "error",
        category: "syntax",
        message: `Unbalanced ${label}: ${opened} '${open}' vs ${closed} '${close}'.`,
        hint: `Add or remove a '${open}' / '${close}' so they match; the file will not parse as-is.`,
      });
    }
  }
  return issues;
}

function analyzeJson(input: AnalyzeInput): CritiqueIssue[] {
  try {
    JSON.parse(input.content);
    return [];
  } catch (error) {
    return [
      {
        rule: "json/invalid",
        severity: "error",
        category: "syntax",
        message: `Invalid JSON: ${
          error instanceof Error ? error.message : String(error)
        }`,
        hint: "Fix the syntax (trailing commas, quotes, brackets) so the file parses.",
      },
    ];
  }
}

/** Language-specific leftovers that are cheap to detect and always worth fixing. */
function analyzeCodeSmells(input: AnalyzeInput): CritiqueIssue[] {
  const issues: CritiqueIssue[] = [];
  if (input.language === "typescript" || input.language === "javascript") {
    const debuggerMatch = /\bdebugger\s*;/.exec(input.content);
    if (debuggerMatch) {
      issues.push({
        rule: "js/debugger-statement",
        severity: "warning",
        category: "completeness",
        message: "A `debugger;` statement is left in the source.",
        line: lineOf(input.content, debuggerMatch.index),
        hint: "Remove it before shipping.",
      });
    }
  }
  if (input.language === "python") {
    const bareExcept = /except\s*:\s*\n\s*(pass|\.\.\.)\b/.exec(input.content);
    if (bareExcept) {
      issues.push({
        rule: "python/silent-except",
        severity: "warning",
        category: "completeness",
        message: "A bare `except:` swallows every error silently.",
        line: lineOf(input.content, bareExcept.index),
        hint: "Catch a specific exception and handle or log it.",
      });
    }
  }
  return issues;
}

export function analyzeCode(input: AnalyzeInput): CritiqueIssue[] {
  const completeness = analyzeCompleteness(input);
  const smells = analyzeCodeSmells(input);
  switch (input.language) {
    case "html":
      return [...analyzeHtml(input), ...completeness, ...smells];
    case "xml":
      return [...analyzeXml(input), ...completeness, ...smells];
    case "kotlin":
      return [...analyzeKotlin(input), ...completeness, ...smells];
    case "json":
      return [...analyzeJson(input), ...completeness, ...smells];
    default:
      return DELIMITER_LANGUAGES.has(input.language)
        ? [...analyzeDelimiters(input), ...completeness, ...smells]
        : [...completeness, ...smells];
  }
}
