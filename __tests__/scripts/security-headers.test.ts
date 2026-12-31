import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  applySecurityHeaders,
  contentSecurityPolicy,
} from "../../scripts/security-headers.mjs";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

function headerRecorder() {
  const headers = new Map<string, string>();
  return {
    headers,
    res: {
      setHeader: (name: string, value: string) => headers.set(name, value),
    },
  };
}

describe("contentSecurityPolicy", () => {
  const directives = new Map(
    contentSecurityPolicy()
      .split("; ")
      .map((directive) => {
        const [name, ...values] = directive.split(" ");
        return [name, values.join(" ")];
      }),
  );

  it("never allows eval or third-party script origins", () => {
    expect(directives.get("script-src")).not.toContain("'unsafe-eval'");
    expect(directives.get("script-src")).toBe(
      "'self' 'unsafe-inline' 'wasm-unsafe-eval'",
    );
  });

  it("permits WebAssembly compilation for the Flutter renderer", () => {
    expect(directives.get("script-src")).toContain("'wasm-unsafe-eval'");
  });

  it("blocks plugin content, base rewriting and cross-origin form posts", () => {
    expect(directives.get("object-src")).toBe("'none'");
    expect(directives.get("base-uri")).toBe("'self'");
    expect(directives.get("form-action")).toBe("'self'");
    expect(directives.get("frame-ancestors")).toBe("'self'");
  });

  it("allows the blob workers Monaco and the preview tabs need", () => {
    expect(directives.get("worker-src")).toBe("'self' blob:");
    expect(directives.get("frame-src")).toContain("blob:");
  });
});

describe("applySecurityHeaders", () => {
  it("sets the CSP next to the existing framing and sniffing guards", () => {
    const { headers, res } = headerRecorder();

    applySecurityHeaders(res);

    expect(headers.get("Content-Security-Policy")).toBe(
      contentSecurityPolicy(),
    );
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
  });

  it("stays in step with the Caddyfile the cloud stack ships", () => {
    const caddyfile = readFileSync(
      path.join(repoRoot, "deploy/cloud/Caddyfile"),
      "utf8",
    );

    expect(caddyfile).toContain(
      `Content-Security-Policy "${contentSecurityPolicy()}"`,
    );
  });
});
