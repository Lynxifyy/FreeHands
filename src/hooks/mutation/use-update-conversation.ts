import { useMutation, useQueryClient } from "@tanstack/react-query";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { patchConversationInCache } from "./conversation-mutation-utils";

export const useUpdateConversation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (variables: { conversationId: string; newTitle: string }) =>
      AgentServerConversationService.updateConversationTitle(
        variables.conversationId,
        variables.newTitle,
      ),
    onMutate: async (variables) => {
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

      patchConversationInCache(queryClient, variables.conversationId, {
        title: variables.newTitle,
      });

      return { previousEntries };
    },
    onError: (err, variables, context) => {
      context?.previousEntries.forEach(([key, data]) => {
        queryClient.setQueryData(key, data);
      });
    },
    onSettled: (data, error, variables) => {
      // Invalidate and refetch the conversation list to show the updated title
      queryClient.invalidateQueries({
        queryKey: ["user", "conversations"],
      });

      // Also invalidate the specific conversation query
      queryClient.invalidateQueries({
        queryKey: ["user", "conversation", variables.conversationId],
      });
    },
  });
};
