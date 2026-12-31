import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OLI_MODE_STORAGE_KEY } from "#/constants/oli-local";
import { useOliSession } from "#/hooks/use-oli-session";

const DEMO_LAST_STEP_MS = 5000;

async function flushDemo() {
  await act(async () => {
    vi.advanceTimersByTime(DEMO_LAST_STEP_MS);
  });
}

describe("useOliSession (demo engine)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
    window.localStorage.setItem(OLI_MODE_STORAGE_KEY, "demo");
  });

  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
  });

  it("runs a turn through the phase machine and records the trace", async () => {
    // Arrange
    const { result } = renderHook(() => useOliSession());

    // Act
    act(() => result.current.submit("find where oli routes to settings"));

    // Assert: the request is in the transcript and a phase is already running.
    expect(result.current.state.timeline[0]).toMatchObject({
      kind: "message",
      role: "user",
      text: "find where oli routes to settings",
    });
    expect(result.current.busy).toBe(true);

    // Act
    await flushDemo();

    // Assert: the scripted engine finished with a trace and an answer.
    expect(result.current.state.phase).toBe("idle");
    expect(result.current.busy).toBe(false);
    const trace = result.current.state.timeline.find(
      (item) => item.kind === "trace",
    );
    expect(trace).toMatchObject({
      kind: "trace",
      trace: { tool: "search_text", status: "ok" },
    });
    expect(
      result.current.state.timeline.some(
        (item) => item.kind === "message" && item.role === "assistant",
      ),
    ).toBe(true);
  });

  it("holds a proposed patch until the reader applies it", async () => {
    // Arrange
    const { result } = renderHook(() => useOliSession());

    // Act
    act(() => result.current.submit("fix the sidebar oli link"));
    await flushDemo();

    // Assert: the engine stops at the confirmation gate.
    const diff = result.current.state.timeline.find(
      (item) => item.kind === "diff",
    );
    expect(diff).toMatchObject({ kind: "diff", status: "pending" });

    // Act
    act(() => {
      if (diff?.kind === "diff") result.current.confirmPatch(diff.diff.patchId);
    });

    // Assert
    const applied = result.current.state.timeline.find(
      (item) => item.kind === "diff",
    );
    expect(applied).toMatchObject({ status: "applied" });
  });

  it("discards a patch without touching it", async () => {
    const { result } = renderHook(() => useOliSession());

    act(() => result.current.submit("patch the sidebar link"));
    await flushDemo();

    const diff = result.current.state.timeline.find(
      (item) => item.kind === "diff",
    );
    act(() => {
      if (diff?.kind === "diff") result.current.discardPatch(diff.diff.patchId);
    });

    expect(
      result.current.state.timeline.find((item) => item.kind === "diff"),
    ).toMatchObject({ status: "discarded" });
  });

  it("recalls submitted prompts in order", async () => {
    const { result } = renderHook(() => useOliSession());

    act(() => result.current.submit("first request"));
    await flushDemo();
    act(() => result.current.submit("second request"));

    expect(result.current.state.history).toEqual([
      "first request",
      "second request",
    ]);
  });

  it("stops a running turn and clears the phase", async () => {
    const { result } = renderHook(() => useOliSession());

    act(() => result.current.submit("run the test suite"));
    expect(result.current.busy).toBe(true);

    act(() => result.current.cancel());

    expect(result.current.state.phase).toBe("idle");
    expect(result.current.busy).toBe(false);
  });

  it("remembers the engine the reader picked", () => {
    const { result } = renderHook(() => useOliSession());

    act(() => result.current.setMode("backend"));

    expect(window.localStorage.getItem(OLI_MODE_STORAGE_KEY)).toBe("backend");
    expect(result.current.state.mode).toBe("backend");
  });
});
