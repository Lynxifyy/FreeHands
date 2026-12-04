import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Provider } from "#/types/settings";
import { useErrorMessageStore } from "#/stores/error-message-store";
import { ExecutionStatus } from "#/types/agent-server/core";
import {
  resumeConversation,
  updateConversationExecutionStatusInCache,
  invalidateConversationQueries,
} from "./conversation-mutation-utils";

export const useUnifiedResumeConversation = () => {
  const queryClient = useQueryClient();
  const removeErrorMessage = useErrorMessageStore(
    (state) => state.removeErrorMessage,
  );

  return useMutation({
    mutationKey: ["start-conversation"],
    mutationFn: async (variables: {
      conversationId: string;
      providers?: Provider[];
    }) => resumeConversation(variables.conversationId),
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: ["user", "conversations"] });
      // Match every cache shape under the prefix: the paginated list stores
      // `{ pages: ... }`, not a bare array, so an exact read misses it.
      const previousConversations = queryClient.getQueriesData({
        queryKey: ["user", "conversations"],
      });
      const previousDetail = queryClient.getQueriesData({
        queryKey: ["user", "conversation", variables.conversationId],
      });
      // Reflect the click immediately instead of waiting for the round-trip.
      updateConversationExecutionStatusInCache(
        queryClient,
        variables.conversationId,
        ExecutionStatus.RUNNING,
      );

      return { previousConversations, previousDetail };
    },
    onError: (_, __, context) => {
      for (const [key, data] of context?.previousConversations ?? []) {
        queryClient.setQueryData(key, data);
      }
      for (const [key, data] of context?.previousDetail ?? []) {
        queryClient.setQueryData(key, data);
      }
    },
    onSettled: (_, __, variables) => {
      invalidateConversationQueries(queryClient, variables.conversationId);
    },
    onSuccess: () => {
      removeErrorMessage();
    },
  });
};
