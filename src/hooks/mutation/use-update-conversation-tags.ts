import { useMutation, useQueryClient } from "@tanstack/react-query";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { patchConversationInCache } from "./conversation-mutation-utils";

export const useUpdateConversationTags = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (variables: {
      conversationId: string;
      tags: Record<string, string>;
    }) =>
      AgentServerConversationService.updateConversationTags(
        variables.conversationId,
        variables.tags,
      ),
    onMutate: async (variables) => {
      // The active conversation is cached under a prefix-extended key
      // (`["user", "conversation", id, backendId, orgId]`) and the list is a
      // paginated infinite query. Prefix-match both so the optimistic change
      // reaches what is actually rendered.
      const prefix = [
        "user",
        "conversation",
        variables.conversationId,
      ] as const;
      await queryClient.cancelQueries({ queryKey: prefix });
      await queryClient.cancelQueries({ queryKey: ["user", "conversations"] });

      const previousEntries = [
        ...queryClient.getQueriesData({ queryKey: prefix }),
        ...queryClient.getQueriesData({
          queryKey: ["user", "conversations"],
        }),
      ];

      patchConversationInCache(queryClient, variables.conversationId, {
        tags: variables.tags,
      });

      return { previousEntries };
    },
    onError: (err, variables, context) => {
      context?.previousEntries.forEach(([key, data]) => {
        queryClient.setQueryData(key, data);
      });
    },
    onSettled: (data, error, variables) => {
      // Invalidate and refetch the conversation list to show the updated tags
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
