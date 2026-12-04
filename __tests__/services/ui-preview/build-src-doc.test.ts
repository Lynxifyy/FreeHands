import { describe, expect, it } from "vitest";

import {
  buildPreviewSrcDoc,
  type PreviewSrcDocInput,
} from "#/services/ui-preview/build-src-doc";

const base: PreviewSrcDocInput = {
  format: "xml",
  content: "<LinearLayout />",
};

describe("buildPreviewSrcDoc", () => {
  it("passes a full HTML document through untouched", () => {
    const doc = "<!doctype html><html><body><h1>Hi</h1></body></html>";
    const html = buildPreviewSrcDoc({ format: "html", content: doc });

    expect(html).toBe(doc);
  });

  it("wraps a bare HTML fragment in a document", () => {
    const html = buildPreviewSrcDoc({ format: "html", content: "<p>frag</p>" });
    expect(html).toMatch(/^<!doctype html>/i);
    expect(html).toContain("<p>frag</p>");
  });

  it("renders SVG inside a centering document", () => {
    const html = buildPreviewSrcDoc({
      format: "svg",
      content: '<svg viewBox="0 0 10 10"><circle r="5" /></svg>',
    });

    // The SVG is embedded as an image so any script it contains stays inert.
    const match = /src="data:image\/svg\+xml;base64,([^"]+)"/.exec(html);
    expect(match).not.toBeNull();
    const decoded = Buffer.from(match![1], "base64").toString("utf8");
    expect(decoded).toContain("<circle");
    expect(html).toContain("display:flex");
  });

  it("does not execute script embedded in an SVG", () => {
    const html = buildPreviewSrcDoc({
      format: "svg",
      content: '<svg><script>alert(1)</script><circle r="5" /></svg>',
    });

    expect(html).not.toContain("<script>alert(1)</script>");
  });

  it("transforms an XML layout and lists its warnings", () => {
    const html = buildPreviewSrcDoc({
      format: "xml",
      content:
        '<LinearLayout xmlns:android="http://schemas.android.com/apk/res/android"><MyWidget /></LinearLayout>',
    });

    expect(html).toContain('data-android-type="LinearLayout"');
    expect(html).toContain("MyWidget");
    expect(html).toContain("oh-preview-warnings");
  });

  it("transforms Compose source and lists its warnings", () => {
    const html = buildPreviewSrcDoc({
      format: "compose",
      content: '@Composable fun X() { Column { Text("hi") } }',
    });

    expect(html).toContain("flex-direction:column");
    expect(html).toContain("hi");
  });

  it("escapes warning text so a file name cannot inject markup", () => {
    const html = buildPreviewSrcDoc({
      ...base,
      content: "<LinearLayout><Bad/><script>alert(1)</script></LinearLayout>",
    });

    expect(html).not.toContain("<script>alert(1)</script>");
  });

  it("renders markdown content as formatted, escaped HTML", () => {
    const html = buildPreviewSrcDoc({
      format: "markdown",
      content: "# Title\n\n<script>alert(1)</script>",
    });

    expect(html).toContain("<h1>Title</h1>");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("adds a base href so a fragment's relative assets resolve", () => {
    const html = buildPreviewSrcDoc({
      format: "html",
      content: '<link rel="stylesheet" href="style.css" /><p>hi</p>',
      baseHref: "http://localhost:3000/api/workspace/site/",
    });

    expect(html).toContain(
      '<base href="http://localhost:3000/api/workspace/site/" />',
    );
    expect(html.indexOf("<base")).toBeLessThan(html.indexOf("style.css"));
  });

  it("injects the base href into a full document head once", () => {
    const doc =
      "<!doctype html><html><head><title>x</title></head><body><h1>Hi</h1></body></html>";
    const html = buildPreviewSrcDoc({
      format: "html",
      content: doc,
      baseHref: "http://localhost:3000/site/",
    });

    expect(html.match(/<base /g)).toHaveLength(1);
    expect(html).toContain('<head><base href="http://localhost:3000/site/" />');
    expect(html).toContain("<h1>Hi</h1>");
  });
});
