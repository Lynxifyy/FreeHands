import { isNativeShell } from "#/utils/native-shell";

/**
 * Bridge to the Android app's native on-device agent.
 *
 * The on-device host runs the local model, accessibility dispatcher and live
 * feed inside the app. It is not an agent server: there is no URL to connect
 * to and no API key, which is why the onboarding option launches the native
 * screen instead of creating a backend record.
 */
export interface OnDeviceHostBridge {
  /** Opens the native agent screen. */
  start: () => Promise<void>;
  /** RAM the native stack is allowed to use on this device, in MB. */
  getMemoryBudgetMb: () => Promise<number>;
}

declare global {
  interface Window {
    freehandsOnDevice?: OnDeviceHostBridge;
  }
}

export function getOnDeviceHostBridge(): OnDeviceHostBridge | null {
  if (typeof window === "undefined") return null;
  return window.freehandsOnDevice ?? null;
}

/**
 * Adapt the Capacitor plugin registry to the plain bridge the UI reads.
 * Returns false when the shell has no such plugin.
 */
export function installOnDeviceHostBridge(): boolean {
  if (typeof window === "undefined") return false;
  const plugin = window.Capacitor?.Plugins?.FreeHandsOnDevice;
  if (!plugin) return false;

  window.freehandsOnDevice = {
    start: async () => {
      await plugin.start();
    },
    getMemoryBudgetMb: async () => {
      const result = await plugin.getMemoryBudgetMb();
      return result.budgetMb;
    },
  };
  return true;
}

/** True only inside the packaged Android app with the native bridge present. */
export function isOnDeviceHostSupported(): boolean {
  return isNativeShell() && getOnDeviceHostBridge() !== null;
}
