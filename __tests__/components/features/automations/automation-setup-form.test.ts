import { describe, expect, it } from "vitest";

import {
  buildDefaultEventTestPayload,
  buildStarterPython,
  deriveName,
  existingTarballDisplayName,
  parseEventTestPayload,
} from "#/components/features/automations/setup/automation-setup-form";

describe("deriveName", () => {
  it("drops the request phrasing and keeps the first sentence", () => {
    expect(deriveName("Create an automation that triages new issues.")).toBe(
      "Triages New Issues",
    );
  });

  it("falls back to the prompt itself when the phrasing is not a request", () => {
    expect(deriveName("nightly dependency review")).toBe(
      "Nightly Dependency Review",
    );
  });

  it("keeps at most four words", () => {
    expect(deriveName("summarise every open pull request daily please")).toBe(
      "Summarise Every Open Pull",
    );
  });
});

describe("existingTarballDisplayName", () => {
  it("returns the last path segment, decoded", () => {
    expect(existingTarballDisplayName("plugin-spec://runs/my%20bundle")).toBe(
      "my bundle",
    );
  });

  it("returns an empty string for a blank path", () => {
    expect(existingTarballDisplayName("   ")).toBe("");
  });

  it("returns the raw segment when it is not valid percent-encoding", () => {
    expect(existingTarballDisplayName("a/%E0%A4%A")).toBe("%E0%A4%A");
  });
});

describe("buildDefaultEventTestPayload", () => {
  it("renders an editable JSON body for the chosen source and key", () => {
    const payload = buildDefaultEventTestPayload("linear", "Issue");

    expect(JSON.parse(payload)).toEqual({
      source: "linear",
      event: "Issue",
      action: "test",
    });
  });

  it("falls back to the defaults for blank values", () => {
    const payload = buildDefaultEventTestPayload("", "");

    expect(JSON.parse(payload)).toMatchObject({
      source: "github",
      action: "test",
    });
  });
});

describe("parseEventTestPayload", () => {
  it("parses an object body", () => {
    expect(parseEventTestPayload('{"source":"github"}')).toEqual({
      source: "github",
    });
  });

  it("rejects blank, malformed, and non-object bodies", () => {
    expect(parseEventTestPayload("   ")).toBeNull();
    expect(parseEventTestPayload("{not json")).toBeNull();
    expect(parseEventTestPayload("[]")).toBeNull();
    expect(parseEventTestPayload("42")).toBeNull();
  });
});

describe("buildStarterPython", () => {
  it("embeds the prompt as a literal and reports back to the callback URL", () => {
    const source = buildStarterPython('say "hi"');

    expect(source).toContain('prompt = "say \\"hi\\""');
    expect(source).toContain("AUTOMATION_CALLBACK_URL");
    expect(source).toContain('fire_callback("FAILED", str(exc))');
  });
});
