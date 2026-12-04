import { afterEach, describe, expect, it, vi } from "vitest";

import {
  getOnDeviceHostBridge,
  installOnDeviceHostBridge,
  isOnDeviceHostSupported,
} from "#/utils/on-device-host";

function setCapacitor(runtime: unknown) {
  Object.defineProperty(window, "Capacitor", {
    configurable: true,
    value: runtime,
  });
}

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).Capacitor;
  delete (window as unknown as Record<string, unknown>).freehandsOnDevice;
});

describe("on-device host bridge", () => {
  it("adapts the Capacitor plugin and reports the memory budget", async () => {
    const start = vi.fn().mockResolvedValue(undefined);
    const getMemoryBudgetMb = vi.fn().mockResolvedValue({ budgetMb: 614 });
    setCapacitor({
      isNativePlatform: () => true,
      Plugins: { FreeHandsOnDevice: { start, getMemoryBudgetMb } },
    });

    expect(installOnDeviceHostBridge()).toBe(true);
    expect(isOnDeviceHostSupported()).toBe(true);

    const bridge = getOnDeviceHostBridge();
    expect(bridge).not.toBeNull();
    await bridge!.start();
    await expect(bridge!.getMemoryBudgetMb()).resolves.toBe(614);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("stays unavailable outside the Android shell", () => {
    setCapacitor({ isNativePlatform: () => false, Plugins: {} });

    expect(installOnDeviceHostBridge()).toBe(false);
    expect(isOnDeviceHostSupported()).toBe(false);
    expect(getOnDeviceHostBridge()).toBeNull();
  });
});
