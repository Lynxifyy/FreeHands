import type { StateStorage } from "zustand/middleware";

/**
 * localStorage that never throws. Persisted UI state is best-effort: a
 * disabled store (`SecurityError`), a full quota (`QuotaExceededError`), or a
 * corrupted value must not take down the app or the store action that wrote it.
 */
export const safeLocalStorage: StateStorage = {
  getItem: (name) => {
    if (typeof window === "undefined") return null;
    try {
      return window.localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem: (name, value) => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(name, value);
    } catch {
      // Quota or privacy-mode failure: keep the in-memory state.
    }
  },
  removeItem: (name) => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.removeItem(name);
    } catch {
      // Nothing else to do.
    }
  },
};
