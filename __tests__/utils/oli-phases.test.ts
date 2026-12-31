import { describe, expect, it } from "vitest";
import {
  OLI_ASCII_SPINNER_FRAMES,
  OLI_SPINNER_FRAMES,
  formatOliElapsed,
  isOliPhaseActive,
  oliPhaseTag,
  oliStatusForPhase,
  spinnerFrame,
  summarizeUnifiedDiff,
} from "#/utils/oli-phases";

describe("spinnerFrame", () => {
  it("cycles the braille frames and wraps around", () => {
    expect(spinnerFrame(0)).toBe(OLI_SPINNER_FRAMES[0]);
    expect(spinnerFrame(OLI_SPINNER_FRAMES.length)).toBe(OLI_SPINNER_FRAMES[0]);
    // A negative tick still lands on a frame rather than reading out of range.
    expect(spinnerFrame(-1)).toBe(OLI_SPINNER_FRAMES[1]);
  });

  it("falls back to ASCII frames for terminals without braille", () => {
    expect(spinnerFrame(1, { ascii: true })).toBe(
      OLI_ASCII_SPINNER_FRAMES[1],
    );
  });
});

describe("formatOliElapsed", () => {
  it("formats sub-second, second and minute ranges the way the CLI does", () => {
    expect(formatOliElapsed(820)).toBe("820ms");
    expect(formatOliElapsed(1420)).toBe("1.42s");
    expect(formatOliElapsed(64_000)).toBe("1m 04s");
  });
});

describe("phase helpers", () => {
  it("treats only in-flight phases as active", () => {
    expect(isOliPhaseActive("executing")).toBe(true);
    expect(isOliPhaseActive("awaiting_confirmation")).toBe(false);
    expect(isOliPhaseActive("idle")).toBe(false);
  });

  it("shows the coding face while tools run and the thinking face otherwise", () => {
    expect(oliStatusForPhase("executing")).toBe("coding");
    expect(oliStatusForPhase("retrieving")).toBe("thinking");
  });

  it("renders the wire value as an upper-case badge", () => {
    expect(oliPhaseTag("awaiting_confirmation")).toBe("AWAITING CONFIRMATION");
  });
});

describe("summarizeUnifiedDiff", () => {
  it("counts content lines and ignores file headers", () => {
    const diff = [
      "--- a/file.ts",
      "+++ b/file.ts",
      "@@ -1,2 +1,3 @@",
      "-const a = 1;",
      "+const a = 2;",
      "+const b = 3;",
    ].join("\n");

    expect(summarizeUnifiedDiff(diff)).toEqual({ added: 2, removed: 1 });
  });
});
