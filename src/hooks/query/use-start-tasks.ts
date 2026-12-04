import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import type { AppConversationStartTask } from "#/api/conversation-service/agent-server-conversation-service.types";
import { useStartTasksStore } from "#/stores/start-tasks-store";

const START_TASK_POLL_INTERVAL_MS = 2000;

const isSettled = (task: AppConversationStartTask) =>
  task.status === "READY" || task.status === "ERROR";

/**
 * Hook to fetch in-progress conversation start tasks.
 *
 * Cloud conversation creation returns a start task before the app conversation
 * exists; the ids are registered by `useCreateConversation` and polled here
 * until they reach READY or ERROR.
 *
 * @param limit Maximum number of tasks to return (max 100)
 * @returns Query result with array of in-progress start tasks
 */
export const useStartTasks = (limit = 10) => {
  const taskIds = useStartTasksStore((state) => state.taskIds);
  const ids = taskIds.slice(0, limit);

  const query = useQuery({
    queryKey: ["start-tasks", "search", limit, ids],
    queryFn: async () => {
      const tasks = await Promise.all(
        ids.map((id) => AgentServerConversationService.getStartTask(id)),
      );
      return tasks.filter(
        (task): task is AppConversationStartTask => task !== null,
      );
    },
    enabled: ids.length > 0,
    staleTime: 0,
    refetchInterval: (query) => {
      const tasks = query.state.data;
      if (!tasks?.some((task) => !isSettled(task))) return false;
      return START_TASK_POLL_INTERVAL_MS;
    },
    retry: false,
    meta: { disableToast: true },
  });

  useEffect(() => {
    query.data?.forEach((task) => {
      if (isSettled(task)) {
        useStartTasksStore.getState().removeTask(task.id);
      }
    });
  }, [query.data]);

  return query;
};
