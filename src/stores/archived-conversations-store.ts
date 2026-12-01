import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { safeLocalStorage } from "#/utils/safe-storage";

export const ARCHIVED_CONVERSATIONS_STORAGE_KEY = "archived-conversations";

interface ArchivedConversationsState {
  archivesByBackendId: Record<string, string[]>;
}

interface ArchivedConversationsActions {
  archiveConversation: (backendId: string, conversationId: string) => void;
  removeArchivedConversation: (
    backendId: string,
    conversationId: string,
  ) => void;
  isArchived: (backendId: string, conversationId: string) => boolean;
}

type ArchivedConversationsStore = ArchivedConversationsState &
  ArchivedConversationsActions;

const initialState: ArchivedConversationsState = {
  archivesByBackendId: {},
};

function getArchivesForBackend(
  archivesByBackendId: Record<string, string[]>,
  backendId: string,
): string[] {
  return archivesByBackendId[backendId] ?? [];
}

export const useArchivedConversationsStore =
  create<ArchivedConversationsStore>()(
    persist(
      (set, get) => ({
        ...initialState,

        archiveConversation: (backendId, conversationId) =>
          set((state) => {
            // Read inside the updater so concurrent calls in one tick can't
            // overwrite each other with a stale snapshot.
            const current = getArchivesForBackend(
              state.archivesByBackendId,
              backendId,
            );
            if (current.includes(conversationId)) {
              return state;
            }
            return {
              archivesByBackendId: {
                ...state.archivesByBackendId,
                [backendId]: [conversationId, ...current],
              },
            };
          }),

        removeArchivedConversation: (backendId, conversationId) =>
          set((state) => {
            const current = getArchivesForBackend(
              state.archivesByBackendId,
              backendId,
            );
            if (!current.includes(conversationId)) {
              return state;
            }
            return {
              archivesByBackendId: {
                ...state.archivesByBackendId,
                [backendId]: current.filter((id) => id !== conversationId),
              },
            };
          }),

        isArchived: (backendId, conversationId) =>
          getArchivesForBackend(get().archivesByBackendId, backendId).includes(
            conversationId,
          ),
      }),
      {
        name: ARCHIVED_CONVERSATIONS_STORAGE_KEY,
        storage: createJSONStorage(() => safeLocalStorage),
        partialize: (state): ArchivedConversationsState => ({
          archivesByBackendId: state.archivesByBackendId,
        }),
      },
    ),
  );
