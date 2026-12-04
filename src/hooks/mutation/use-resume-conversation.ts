import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ExecutionStatus } from "#/types/agent-server/core";
import {
  invalidateConversationQueries,
  resumeConversation,
  updateConversationExecutionStatusInCache,
} from "./conversation-mutation-utils";

export const useResumeConversation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (variables: { conversationId: string }) =>
      resumeConversation(variables.conversationId),
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: ["user", "conversations"] });
      const previousConversations = queryClient.getQueriesData({
        queryKey: ["user", "conversations"],
      });
      const previousDetail = queryClient.getQueriesData({
        queryKey: ["user", "conversation", variables.conversationId],
      });
      updateConversationExecutionStatusInCache(
        queryClient,
        variables.conversationId,
        ExecutionStatus.RUNNING,
      );

      return { previousConversations, previousDetail };
    },
    onError: (_, __, context) => {
      context?.previousConversations?.forEach(([key, data]) => {
        queryClient.setQueryData(key, data);
      });
      context?.previousDetail?.forEach(([key, data]) => {
        queryClient.setQueryData(key, data);
      });
    },
    onSettled: (_, __, variables) => {
      invalidateConversationQueries(queryClient, variables.conversationId);
    },
  });
};
