import { describe, expect, it } from "vitest";
import { OLI_NOTIFICATIONS, parseOliFrame } from "#/api/oli-local/protocol";

describe("parseOliFrame", () => {
  it("reads a phase notification into the phase machine", () => {
    // Arrange
    const frame = {
      jsonrpc: "2.0",
      method: OLI_NOTIFICATIONS.phase,
      params: { phase: "retrieving", label: "Searching", progress: 0.4 },
    };

    // Act
    const event = parseOliFrame(frame);

    // Assert
    expect(event).toEqual({
      kind: "phase",
      phase: "retrieving",
      label: "Searching",
      progress: 0.4,
    });
  });

  it("maps snake_case trace fields onto the trace record", () => {
    const frame = {
      jsonrpc: "2.0",
      method: OLI_NOTIFICATIONS.trace,
      params: {
        trace_id: "tr_9",
        tool: "search_text",
        status: "ok",
        duration_ms: 18,
        summary: "2 matches in 1 file",
        output_preview: "src/app.tsx:12",
      },
    };

    expect(parseOliFrame(frame)).toEqual({
      kind: "trace",
      trace: {
        traceId: "tr_9",
        tool: "search_text",
        status: "ok",
        durationMs: 18,
        summary: "2 matches in 1 file",
        outputPreview: "src/app.tsx:12",
      },
    });
  });

  it("ignores an unknown phase instead of guessing", () => {
    expect(
      parseOliFrame({
        method: OLI_NOTIFICATIONS.phase,
        params: { phase: "dreaming" },
      }),
    ).toBeNull();
  });

  it("ignores notifications this page does not render yet", () => {
    expect(
      parseOliFrame({ method: "brain.heartbeat", params: { at: 1 } }),
    ).toBeNull();
  });

  it("drops a diff without a patch body", () => {
    expect(
      parseOliFrame({
        method: OLI_NOTIFICATIONS.diff,
        params: { patch_id: "p1", path: "a.ts" },
      }),
    ).toBeNull();
  });

  it("keeps skill metadata and defaults enabled to true", () => {
    const event = parseOliFrame({
      method: OLI_NOTIFICATIONS.skills,
      params: {
        skills: [
          {
            id: "git-helper",
            name: "Git Helper",
            version: "0.1.0",
            triggers: ["/gs"],
          },
        ],
      },
    });

    expect(event).toEqual({
      kind: "skills",
      skills: [
        {
          id: "git-helper",
          name: "Git Helper",
          version: "0.1.0",
          triggers: ["/gs"],
          enabled: true,
        },
      ],
    });
  });
});
