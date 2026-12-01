import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { safeLocalStorage } from "#/utils/safe-storage";

interface PinnedConversationsState {
  pinsByBackendId: Record<string, string[]>;
}

interface PinnedConversationsActions {
  pinConversation: (backendId: string, conversationId: string) => void;
  unpinConversation: (backendId: string, conversationId: string) => void;
  togglePin: (backendId: string, conversationId: string) => void;
  pruneMissingConversations: (
    backendId: string,
    existingIds: readonly string[],
  ) => void;
}

type PinnedConversationsStore = PinnedConversationsState &
  PinnedConversationsActions;

const initialState: PinnedConversationsState = {
  pinsByBackendId: {},
};

function getPinsForBackend(
  pinsByBackendId: Record<string, string[]>,
  backendId: string,
): string[] {
  return pinsByBackendId[backendId] ?? [];
}

export const usePinnedConversationsStore = create<PinnedConversationsStore>()(
  persist(
    (set) => ({
      ...initialState,

      pinConversation: (backendId, conversationId) =>
        set((state) => {
          const current = getPinsForBackend(state.pinsByBackendId, backendId);
          if (current.includes(conversationId)) {
            return state;
          }
          return {
            pinsByBackendId: {
              ...state.pinsByBackendId,
              [backendId]: [conversationId, ...current],
            },
          };
        }),

      unpinConversation: (backendId, conversationId) =>
        set((state) => {
          const current = getPinsForBackend(state.pinsByBackendId, backendId);
          if (!current.includes(conversationId)) {
            return state;
          }
          return {
            pinsByBackendId: {
              ...state.pinsByBackendId,
              [backendId]: current.filter((id) => id !== conversationId),
            },
          };
        }),

      togglePin: (backendId, conversationId) =>
        set((state) => {
          const current = getPinsForBackend(state.pinsByBackendId, backendId);
          return {
            pinsByBackendId: {
              ...state.pinsByBackendId,
              [backendId]: current.includes(conversationId)
                ? current.filter((id) => id !== conversationId)
                : [conversationId, ...current],
            },
          };
        }),

      pruneMissingConversations: (backendId, existingIds) =>
        set((state) => {
          const existing = new Set(existingIds);
          const current = getPinsForBackend(state.pinsByBackendId, backendId);
          const pruned = current.filter((id) => existing.has(id));
          if (pruned.length === current.length) {
            return state;
          }
          return {
            pinsByBackendId: {
              ...state.pinsByBackendId,
              [backendId]: pruned,
            },
          };
        }),
    }),
    {
      name: "pinned-conversations",
      storage: createJSONStorage(() => safeLocalStorage),
      partialize: (state): PinnedConversationsState => ({
        pinsByBackendId: state.pinsByBackendId,
      }),
    },
  ),
);
