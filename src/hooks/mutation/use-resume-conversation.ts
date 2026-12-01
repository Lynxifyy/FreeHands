import { useMutation, useQueryClient } from "@tanstack/react-query";
import { resumeConversation } from "./conversation-mutation-utils";

export const useResumeConversation = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (variables: { conversationId: string }) =>
      resumeConversation(variables.conversationId),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: ["user", "conversations"] });
      const previousConversations = queryClient.getQueriesData({
        queryKey: ["user", "conversations"],
      });

      return { previousConversations };
    },
    onError: (_, __, context) => {
      context?.previousConversations?.forEach(([key, data]) => {
        queryClient.setQueryData(key, data);
      });
    },
    onSettled: (_, __, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["user", "conversation", variables.conversationId],
      });
      queryClient.invalidateQueries({ queryKey: ["user", "conversations"] });
      queryClient.invalidateQueries({
        queryKey: ["v1-batch-get-app-conversations"],
      });
      queryClient.invalidateQueries({ queryKey: ["unified", "vscode_url"] });
    },
  });
};
