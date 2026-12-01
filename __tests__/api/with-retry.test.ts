import { describe, expect, it, vi } from "vitest";
import { withRetry } from "#/api/with-retry";

const httpError = (status: number) =>
  Object.assign(new Error("boom"), { status });

describe("withRetry", () => {
  it("does not retry a client error that cannot succeed", async () => {
    const fn = vi.fn().mockRejectedValue(httpError(400));

    await expect(withRetry(fn, 3, 1)).rejects.toThrow("boom");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("retries a rate limit and a server error", async () => {
    const rateLimited = vi
      .fn()
      .mockRejectedValueOnce(httpError(429))
      .mockResolvedValue("ok");
    await expect(withRetry(rateLimited, 3, 1)).resolves.toBe("ok");
    expect(rateLimited).toHaveBeenCalledTimes(2);

    const serverError = vi
      .fn()
      .mockRejectedValueOnce(httpError(503))
      .mockResolvedValue("ok");
    await expect(withRetry(serverError, 3, 1)).resolves.toBe("ok");
    expect(serverError).toHaveBeenCalledTimes(2);
  });

  it("stops retrying when the caller aborts", async () => {
    const controller = new AbortController();
    controller.abort();
    const fn = vi.fn().mockRejectedValue(httpError(500));

    await expect(withRetry(fn, 3, 1, controller.signal)).rejects.toThrow(
      "boom",
    );
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("aborts during the backoff sleep instead of running another attempt", async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const fn = vi.fn().mockRejectedValue(httpError(500));
      const retry = withRetry(fn, 3, 60_000, controller.signal);

      await vi.advanceTimersByTimeAsync(0);
      controller.abort();

      await expect(retry).rejects.toThrow("This operation was aborted");
      expect(fn).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
