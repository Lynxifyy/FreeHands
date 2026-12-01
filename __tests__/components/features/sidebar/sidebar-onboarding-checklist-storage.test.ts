import { afterEach, describe, expect, it, vi } from "vitest";
import {
  readSidebarOnboardingChecklistDismissed,
  writeSidebarOnboardingChecklistDismissed,
} from "#/components/features/sidebar/sidebar-onboarding-checklist-storage";

describe("sidebar onboarding checklist storage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it("treats unreadable storage as the default state", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError");
    });

    expect(readSidebarOnboardingChecklistDismissed()).toBe(false);
  });

  it("does not throw when storage rejects a write", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });

    expect(() => writeSidebarOnboardingChecklistDismissed(true)).not.toThrow();
  });
});
