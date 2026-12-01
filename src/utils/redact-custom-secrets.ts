const MASKED_PLACEHOLDER = "<secret-hidden>";

/**
 * Defensive backstop: redact any unmasked value inside a `<CUSTOM_SECRETS>`
 * block before showing dynamic context in the UI, in case backend masking
 * regresses. Text outside the block is untouched.
 */
export function redactCustomSecrets(text: string): string {
  // Regexes are local: the `g` flag makes them stateful, and keeping them
  // scoped to this call avoids cross-call `lastIndex` surprises.

  const OPEN_TAG = "<custom_secrets>";
  const CLOSE_TAG = "</custom_secrets>";
  const lower = text.toLowerCase();
  // `KEY: value` / `KEY=value`, capturing key + separator so only the value changes.
  const secretLine = /^(\s*[^=:\n]+?\s*[:=]\s*)(.+?)\s*$/;

  const redactBody = (body: string) =>
    body
      .split("\n")
      .map((line) => {
        if (line.trim() === "") return line;
        const match = line.match(secretLine);
        if (match) {
          const [, prefix, value] = match;
          return value === MASKED_PLACEHOLDER
            ? line
            : `${prefix}${MASKED_PLACEHOLDER}`;
        }
        // Continuation lines (PEM bodies, wrapped values) have no key to
        // preserve, so mask the whole line.
        return line.replace(/^\s*/, "") === ""
          ? line
          : `${line.match(/^\s*/)?.[0] ?? ""}${MASKED_PLACEHOLDER}`;
      })
      .join("\n");

  let output = "";
  let cursor = 0;
  while (true) {
    const openIndex = lower.indexOf(OPEN_TAG, cursor);
    if (openIndex === -1) {
      output += text.slice(cursor);
      break;
    }
    output += text.slice(cursor, openIndex);
    const bodyStart = openIndex + OPEN_TAG.length;
    let closeIndex = lower.indexOf(CLOSE_TAG, bodyStart);
    if (closeIndex === -1) {
      // Truncated block: redact to the end rather than leak.
      output +=
        text.slice(openIndex, bodyStart) + redactBody(text.slice(bodyStart));
      break;
    }
    // A value that itself contains `</CUSTOM_SECRETS>` must not end the block
    // early. When another block does not start before the next closing tag,
    // and the text in between is still block content (key=value lines), treat
    // that closing tag as embedded and extend to the later one. Text after a
    // genuinely final closing tag stays untouched.
    while (true) {
      const nextClose = lower.indexOf(CLOSE_TAG, closeIndex + CLOSE_TAG.length);
      if (nextClose === -1) break;
      const nextOpen = lower.indexOf(OPEN_TAG, closeIndex + CLOSE_TAG.length);
      if (nextOpen !== -1 && nextOpen < nextClose) break;
      const between = text.slice(closeIndex + CLOSE_TAG.length, nextClose);
      if (!/^\s*[^=:\n]+?[:=]/m.test(between)) break;
      closeIndex = nextClose;
    }
    output +=
      text.slice(openIndex, bodyStart) +
      redactBody(text.slice(bodyStart, closeIndex)) +
      text.slice(closeIndex, closeIndex + CLOSE_TAG.length);
    cursor = closeIndex + CLOSE_TAG.length;
  }
  return output;
}
