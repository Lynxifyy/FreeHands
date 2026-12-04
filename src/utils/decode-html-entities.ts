const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
};

/**
 * Decode HTML entities as inert text. Parsing untrusted text as HTML (via
 * `innerHTML` or DOMParser) can execute markup and collapses whitespace, so
 * this handles the numeric and common named forms directly.
 */
export function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|([a-z][a-z0-9]+));/gi,
    (
      match,
      decimal: string | undefined,
      hex: string | undefined,
      name: string | undefined,
    ) => {
      if (decimal) {
        const code = Number.parseInt(decimal, 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      }
      if (hex) {
        const code = Number.parseInt(hex, 16);
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      }
      return NAMED_ENTITIES[name?.toLowerCase() ?? ""] ?? match;
    },
  );
}
