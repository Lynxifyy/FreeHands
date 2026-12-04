import { describe, expect, it } from "vitest";
import { compareAgentServerVersions } from "@openhands/typescript-client/clients";

describe("vendored TypeScript client patches", () => {
  it("keeps multi-hyphen prerelease identifiers when comparing versions", () => {
    expect(
      compareAgentServerVersions("1.55.0-rc-1", "1.55.0-rc-2"),
    ).toBeLessThan(0);
    expect(
      compareAgentServerVersions("1.55.0-rc-2", "1.55.0-rc-1"),
    ).toBeGreaterThan(0);
    expect(compareAgentServerVersions("1.55.0-rc-1", "1.55.0-rc-1")).toBe(0);
  });
});
