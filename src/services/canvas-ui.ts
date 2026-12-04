import ConversationService from "#/api/conversation-service/conversation-service.api";
import {
  ConversationTab,
  useConversationStore,
} from "#/stores/conversation-store";
import { useFilesTabStore } from "#/stores/files-tab-store";
import { useUiPreviewStore } from "#/stores/ui-preview-store";
import type { CanvasUIAction } from "#/types/agent-server/core";
import { previewFormatForPath } from "#/services/ui-preview/format-detect";
import { setConversationState } from "#/utils/conversation-local-storage";
import { toFilesTabPath } from "#/utils/path-utils";
import { OPEN_VSCODE_EVENT } from "#/utils/vscode-origin";

const VALID_TABS: ReadonlySet<ConversationTab> = new Set<ConversationTab>([
  "files",
  "browser",
  "terminal",
  "planner",
  "tasklist",
  "preview",
]);

type PanelRevealListener = () => void;

const panelRevealListeners = new Set<PanelRevealListener>();

/**
 * Subscribe to requests to reveal the conversation drawer. The store flags set
 * below open the desktop side drawer; at phone width the drawer only exists on
 * the `/conversations/:id/panel` route, so the conversation route listens here
 * and navigates there (see `useConversationPanelRoute`).
 */
export function subscribeToPanelReveal(
  listener: PanelRevealListener,
): () => void {
  panelRevealListeners.add(listener);
  return () => {
    panelRevealListeners.delete(listener);
  };
}

// Mirrors src/hooks/use-select-conversation-tab.ts so a non-React caller (the
// WebSocket dispatch) gets the same "persist the tab and reveal the right
// panel if collapsed" behavior as in-app tab switches.
function navigateToTab(tab: ConversationTab, conversationId: string | null) {
  const store = useConversationStore.getState();
  store.setSelectedTab(tab);
  if (conversationId) {
    setConversationState(conversationId, { selectedTab: tab });
  }
  if (!store.isRightPanelShown) {
    store.setHasRightPanelToggled(true);
    store.setIsRightPanelShown(true);
  }
  panelRevealListeners.forEach((listener) => listener());
}

function isValidTab(value: string): value is ConversationTab {
  return VALID_TABS.has(value as ConversationTab);
}

/**
 * Chat path click → same as agent `navigate_to_file`.
 * Optional `conversationId` tags the selection so FilesTab accepts it.
 */
export function openWorkspaceFile(
  path: string,
  conversationId?: string | null,
): void {
  const conversation = ConversationService.getCurrentConversation();
  handleCanvasUIAction(
    {
      kind: "CanvasUIAction",
      command: "navigate_to_file",
      path,
    } as CanvasUIAction,
    conversationId ?? conversation?.id ?? null,
  );
}

export function handleCanvasUIAction(
  action: CanvasUIAction,
  conversationId: string | null = null,
): void {
  switch (action.command) {
    case "navigate_to_file":
    case "show_preview": {
      // `show_preview` on a file the UI Preview tab can render (HTML, SVG,
      // XML layout, Compose, markdown) opens that tab so the user sees the
      // rendered result; every other file — and `navigate_to_file` always —
      // falls back to the Files tab, which is the raw-source surface.
      if (!action.path) {
        navigateToTab(
          action.command === "show_preview" ? "preview" : "files",
          conversationId,
        );
        return;
      }

      const workingDir =
        ConversationService.getCurrentConversation()?.workspace?.working_dir;
      const path = toFilesTabPath(action.path, workingDir);
      if (!path) {
        navigateToTab(
          action.command === "show_preview" ? "preview" : "files",
          conversationId,
        );
        return;
      }

      const previewFormat =
        action.command === "show_preview" ? previewFormatForPath(path) : null;
      if (previewFormat && conversationId) {
        useUiPreviewStore
          .getState()
          .setTarget(conversationId, { path, format: previewFormat });
        navigateToTab("preview", conversationId);
        return;
      }

      navigateToTab("files", conversationId);
      useFilesTabStore.getState().setSelectedPath(path, conversationId);
      return;
    }
    case "open_tab":
      if (action.tab === "vscode") {
        // The in-app VS Code tab was removed. Ask the drawer's VS Code
        // control to open the editor; keep Files selected as a fallback.
        navigateToTab("files", conversationId);
        if (typeof window !== "undefined") {
          window.dispatchEvent(new Event(OPEN_VSCODE_EVENT));
        }
      } else if (action.tab && isValidTab(action.tab)) {
        navigateToTab(action.tab, conversationId);
      } else if (action.tab) {
        // Surface unknown tab names so they're diagnosable from the browser
        // console rather than failing silently. Valid tabs are listed in
        // VALID_TABS above and mirror ConversationTab.
        console.warn(
          `[canvas_ui] Ignoring open_tab with unknown tab: ${action.tab}`,
        );
      }
      return;
  }
}
