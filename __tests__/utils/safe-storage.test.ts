import { afterEach, describe, expect, it, vi } from "vitest";
import { safeLocalStorage } from "#/utils/safe-storage";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("safeLocalStorage", () => {
  it("round-trips a value", () => {
    safeLocalStorage.setItem("safe-storage-test", "value");
    expect(safeLocalStorage.getItem("safe-storage-test")).toBe("value");
    safeLocalStorage.removeItem("safe-storage-test");
    expect(safeLocalStorage.getItem("safe-storage-test")).toBeNull();
  });

  it("swallows a quota failure instead of failing the store action", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });

    expect(() => safeLocalStorage.setItem("k", "v")).not.toThrow();
  });

  it("returns null when storage access throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });

    expect(safeLocalStorage.getItem("k")).toBeNull();
  });
});
