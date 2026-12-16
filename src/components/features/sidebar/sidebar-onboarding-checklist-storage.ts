import {
  SIDEBAR_ONBOARDING_CHECKLIST_CUSTOMIZE_EXPLORED_STORAGE_KEY,
  SIDEBAR_ONBOARDING_CHECKLIST_DISMISSED_CHANGE_EVENT,
  SIDEBAR_ONBOARDING_CHECKLIST_DISMISSED_STORAGE_KEY,
  SIDEBAR_ONBOARDING_CHECKLIST_MINIMIZED_STORAGE_KEY,
  SIDEBAR_ONBOARDING_CHECKLIST_SLACK_JOINED_STORAGE_KEY,
} from "./sidebar-onboarding-checklist.constants";

function readBoolean(key: string): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    return window.localStorage.getItem(key) === "true";
  } catch {
    return false;
  }
}

function writeBoolean(key: string, value: boolean): void {
  try {
    window.localStorage.setItem(key, value ? "true" : "false");
  } catch {
    // Restricted or full storage must not take the sidebar down.
  }
}

export function readSidebarOnboardingChecklistDismissed(): boolean {
  return readBoolean(SIDEBAR_ONBOARDING_CHECKLIST_DISMISSED_STORAGE_KEY);
}

export function getSidebarOnboardingChecklistDismissedSnapshot(): boolean {
  return readSidebarOnboardingChecklistDismissed();
}

export function subscribeSidebarOnboardingChecklistDismissed(
  onStoreChange: () => void,
): () => void {
  const handleChange = () => onStoreChange();
  window.addEventListener("storage", handleChange);
  window.addEventListener(
    SIDEBAR_ONBOARDING_CHECKLIST_DISMISSED_CHANGE_EVENT,
    handleChange,
  );

  return () => {
    window.removeEventListener("storage", handleChange);
    window.removeEventListener(
      SIDEBAR_ONBOARDING_CHECKLIST_DISMISSED_CHANGE_EVENT,
      handleChange,
    );
  };
}

export function writeSidebarOnboardingChecklistDismissed(
  dismissed: boolean,
): void {
  writeBoolean(SIDEBAR_ONBOARDING_CHECKLIST_DISMISSED_STORAGE_KEY, dismissed);
  window.dispatchEvent(
    new Event(SIDEBAR_ONBOARDING_CHECKLIST_DISMISSED_CHANGE_EVENT),
  );
}

export function readSidebarOnboardingChecklistMinimized(): boolean {
  return readBoolean(SIDEBAR_ONBOARDING_CHECKLIST_MINIMIZED_STORAGE_KEY);
}

/**
 * The user's explicit minimize choice, or `null` when they never toggled it.
 * Callers use `null` to fall back to a viewport-based default.
 */
export function readSidebarOnboardingChecklistMinimizedPreference():
  | boolean
  | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const stored = window.localStorage.getItem(
      SIDEBAR_ONBOARDING_CHECKLIST_MINIMIZED_STORAGE_KEY,
    );
    return stored === null ? null : stored === "true";
  } catch {
    return null;
  }
}

/** Below this height the expanded checklist would leave no room for conversations. */
const SIDEBAR_CHECKLIST_EXPANDED_MIN_VIEWPORT_HEIGHT = 820;

/**
 * Short viewports cannot show the expanded checklist and a usable conversation
 * list at once, so the checklist starts minimized there unless the user chose.
 */
export function prefersMinimizedSidebarChecklist(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return window.matchMedia(
    `(max-height: ${SIDEBAR_CHECKLIST_EXPANDED_MIN_VIEWPORT_HEIGHT}px)`,
  ).matches;
}

export function writeSidebarOnboardingChecklistMinimized(
  minimized: boolean,
): void {
  writeBoolean(SIDEBAR_ONBOARDING_CHECKLIST_MINIMIZED_STORAGE_KEY, minimized);
}

export function readSidebarOnboardingChecklistCustomizeExplored(): boolean {
  return readBoolean(
    SIDEBAR_ONBOARDING_CHECKLIST_CUSTOMIZE_EXPLORED_STORAGE_KEY,
  );
}

export function writeSidebarOnboardingChecklistCustomizeExplored(
  explored: boolean,
): void {
  writeBoolean(
    SIDEBAR_ONBOARDING_CHECKLIST_CUSTOMIZE_EXPLORED_STORAGE_KEY,
    explored,
  );
}

export function readSidebarOnboardingChecklistSlackJoined(): boolean {
  return readBoolean(SIDEBAR_ONBOARDING_CHECKLIST_SLACK_JOINED_STORAGE_KEY);
}

export function writeSidebarOnboardingChecklistSlackJoined(
  joined: boolean,
): void {
  writeBoolean(SIDEBAR_ONBOARDING_CHECKLIST_SLACK_JOINED_STORAGE_KEY, joined);
}
