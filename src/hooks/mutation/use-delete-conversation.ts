import { useMutation, useQueryClient } from "@tanstack/react-query";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { clearConversationLocalStorage } from "#/utils/conversation-local-storage";
import { removeConversationFromCache } from "./conversation-mutation-utils";

export const useDeleteConversation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (variables: { conversationId: string }) =>
      AgentServerConversationService.deleteConversation(
        variables.conversationId,
      ),
    onMutate: async (variables) => {
      // Prefix matches every backend/org paginated cache the sidebar renders.
      await queryClient.cancelQueries({ queryKey: ["user", "conversations"] });
      await queryClient.cancelQueries({
        queryKey: ["user", "conversation", variables.conversationId],
      });
      const previousEntries = [
        ...queryClient.getQueriesData({
          queryKey: ["user", "conversations"],
        }),
        ...queryClient.getQueriesData({
          queryKey: ["user", "conversation", variables.conversationId],
        }),
      ];

      removeConversationFromCache(queryClient, variables.conversationId);

      return { previousEntries };
    },

    onSuccess: (_, variables) => {
      clearConversationLocalStorage(variables.conversationId);
    },

    onError: (err, variables, context) => {
      context?.previousEntries.forEach(([key, data]) => {
        queryClient.setQueryData(key, data);
      });
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["user", "conversations"] });
      // Mirror useCreateConversation: cloud surfaces in-flight
      // conversations via useStartTasks, so invalidate that key too so the
      // panel refreshes regardless of whether the deleted item was a ready
      // conversation or a still-provisioning start task.
      queryClient.invalidateQueries({ queryKey: ["start-tasks"] });
    },
  });
};
