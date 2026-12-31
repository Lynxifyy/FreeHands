import { describe, expect, it, vi } from "vitest";
import { createLogger } from "../../scripts/console-logger.mjs";

function sinks() {
  return {
    console: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
    write: vi.fn(),
  };
}

describe("createLogger", () => {
  it("mirrors every level to the console and the log file", () => {
    const recorded = sinks();
    const log = createLogger("proxy", recorded);

    log.info("listening on 3001");
    log.warn("upstream retry");
    log.error("socket closed");

    expect(recorded.console.log).toHaveBeenCalledWith(
      "[proxy] listening on 3001",
    );
    expect(recorded.console.warn).toHaveBeenCalledWith("[proxy] upstream retry");
    expect(recorded.console.error).toHaveBeenCalledWith(
      "[proxy] socket closed",
    );
    expect(recorded.write.mock.calls).toEqual([
      ["info", "[proxy] listening on 3001"],
      ["warn", "[proxy] upstream retry"],
      ["error", "[proxy] socket closed"],
    ]);
  });
});
