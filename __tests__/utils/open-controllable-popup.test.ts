import { afterEach, describe, expect, it, vi } from "vitest";
import { openControllablePopup } from "#/utils/open-controllable-popup";

describe("openControllablePopup", () => {
  const originalOpen = window.open;

  afterEach(() => {
    window.open = originalOpen;
  });

  it("severs the opener link while keeping the popup handle", () => {
    const popup = { opener: window } as unknown as Window;
    const open = vi.fn(() => popup);
    window.open = open as unknown as typeof window.open;

    expect(openControllablePopup()).toBe(popup);
    expect(open).toHaveBeenCalledWith("about:blank", "_blank");
    // The handle is the point: the caller navigates it and polls `closed`.
    expect(popup.opener).toBeNull();
  });

  it("returns null when the browser blocks the popup", () => {
    window.open = vi.fn(() => null) as unknown as typeof window.open;

    expect(openControllablePopup()).toBeNull();
  });
});
