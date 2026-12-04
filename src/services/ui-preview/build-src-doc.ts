import type { UiPreviewFormat } from "./format-detect";
import { PREVIEW_STYLESHEET } from "./preview-styles";
import { transformComposeToHtml } from "./compose-transform";
import { transformXmlLayoutToHtml } from "./xml-layout-transform";

export interface PreviewSrcDocInput {
  format: UiPreviewFormat;
  content: string;
  /**
   * Absolute URL of the previewed file (or its directory). When set, the
   * generated document gets a `<base href>` so relative assets — CSS, JS,
   * images — resolve instead of 404ing against `about:srcdoc`.
   */
  baseHref?: string | null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderInlineMarkdown(value: string): string {
  return escapeHtml(value)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>")
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" rel="noopener noreferrer">$1</a>',
    );
}

/** Small, dependency-free Markdown renderer for the static preview document. */
function renderMarkdownToHtml(content: string): string {
  const lines = content.split(/\r?\n/);
  const html: string[] = [];
  let inCode = false;
  let codeLines: string[] = [];
  let listType: "ul" | "ol" | null = null;
  let paragraph: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    html.push(`<p>${paragraph.map(renderInlineMarkdown).join(" ")}</p>`);
    paragraph = [];
  };
  const closeList = () => {
    if (!listType) return;
    html.push(`</${listType}>`);
    listType = null;
  };

  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      if (inCode) {
        html.push(
          `<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`,
        );
        codeLines = [];
        inCode = false;
      } else {
        flushParagraph();
        closeList();
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flushParagraph();
      closeList();
      const level = heading[1].length;
      html.push(`<h${level}>${renderInlineMarkdown(heading[2])}</h${level}>`);
      continue;
    }

    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      flushParagraph();
      closeList();
      html.push("<hr />");
      continue;
    }

    const unordered = /^\s*[-*+]\s+(.*)$/.exec(line);
    const ordered = /^\s*\d+\.\s+(.*)$/.exec(line);
    if (unordered || ordered) {
      flushParagraph();
      const nextType = unordered ? "ul" : "ol";
      if (listType !== nextType) {
        closeList();
        listType = nextType;
        html.push(`<${listType}>`);
      }
      html.push(`<li>${renderInlineMarkdown((unordered ?? ordered)![1])}</li>`);
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      flushParagraph();
      closeList();
      html.push(
        `<blockquote>${renderInlineMarkdown(line.replace(/^\s*>\s?/, ""))}</blockquote>`,
      );
      continue;
    }

    if (line.trim() === "") {
      flushParagraph();
      closeList();
      continue;
    }

    paragraph.push(line);
  }

  if (inCode) {
    html.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
  }
  flushParagraph();
  closeList();
  return html.join("\n");
}

function warningsBlock(warnings: string[]): string {
  if (warnings.length === 0) return "";
  const items = warnings
    .map((warning) => `<li>${escapeHtml(warning)}</li>`)
    .join("");
  return `<div class="oh-preview-warnings" role="note">${items
    .replace(/^/, "<ul>")
    .replace(/$/, "</ul>")}</div>`;
}

function baseTag(baseHref: string | null | undefined): string {
  return baseHref ? `<base href="${escapeHtml(baseHref)}" />` : "";
}

function documentShell(body: string, baseHref?: string | null): string {
  return [
    "<!doctype html>",
    '<html><head><meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    baseTag(baseHref),
    `<style>${PREVIEW_STYLESHEET}</style>`,
    `</head><body>${body}</body></html>`,
  ].join("");
}

function isFullHtmlDocument(content: string): boolean {
  return /<!doctype\s+html|<html[\s>]/i.test(content);
}

function toBase64(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * Insert a `<base>` into an authored HTML document. A full document keeps its
 * own markup; we only add the tag so relative assets resolve in the sandbox.
 * Falls back to prepending when the document has no `<head>`.
 */
function injectBaseHref(html: string, baseHref?: string | null): string {
  if (!baseHref) return html;
  if (/<base(?:\s[^>]*)?>/i.test(html)) return html;
  const tag = baseTag(baseHref);
  // `<head(?:\s[^>]*)?>` — a bare `<head[^>]*>` also matches `<header>`, which
  // would inject the base tag into the body of a document that has no head.
  if (/<head(?:\s[^>]*)?>/i.test(html)) {
    return html.replace(/<head(?:\s[^>]*)?>/i, (head) => `${head}${tag}`);
  }
  if (/<html(?:\s[^>]*)?>/i.test(html)) {
    return html.replace(
      /<html(?:\s[^>]*)?>/i,
      (htmlTag) => `${htmlTag}<head>${tag}</head>`,
    );
  }
  return `${tag}${html}`;
}

/**
 * Builds the `srcdoc` for the UI Preview iframe.
 *
 * A complete HTML document is passed through untouched so the preview is
 * faithful (the iframe is sandboxed, so authored script cannot reach Canvas).
 * An HTML fragment is wrapped in a document so it renders, and every other
 * format is transformed to a static, script-free document. Transform warnings
 * are surfaced above the preview so an approximate render is never mistaken
 * for a pixel-accurate one.
 */
export function buildPreviewSrcDoc({
  format,
  content,
  baseHref,
}: PreviewSrcDocInput) {
  switch (format) {
    case "html":
      return isFullHtmlDocument(content)
        ? injectBaseHref(content, baseHref)
        : documentShell(content, baseHref);
    case "svg":
      // Render through an <img>: SVG loaded as an image cannot execute
      // <script>, on* handlers, or <foreignObject> content. Interpolating the
      // raw markup let an untrusted SVG run script in the preview frame.
      return documentShell(
        `<div style="display:flex;align-items:center;justify-content:center;min-height:80vh"><img alt="SVG preview" style="max-width:100%;height:auto" src="data:image/svg+xml;base64,${toBase64(
          content,
        )}" /></div>`,
        baseHref,
      );
    case "xml": {
      const { html, warnings } = transformXmlLayoutToHtml(content);
      return documentShell(warningsBlock(warnings) + html, baseHref);
    }
    case "compose": {
      const { html, warnings } = transformComposeToHtml(content);
      return documentShell(warningsBlock(warnings) + html, baseHref);
    }
    case "markdown":
      return documentShell(renderMarkdownToHtml(content), baseHref);
    default:
      return documentShell(
        `<div class="oh-preview-warnings">Unsupported preview format</div>`,
        baseHref,
      );
  }
}
