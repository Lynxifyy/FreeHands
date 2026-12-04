import { create } from "zustand";

/**
 * Cloud conversation creation returns a start task before an
 * `app_conversation_id` exists. There is no list endpoint for in-flight start
 * tasks, so the ids observed at creation time are tracked here and
 * `useStartTasks` polls each one until it settles.
 */
interface StartTasksState {
  taskIds: string[];
  addTask: (taskId: string) => void;
  removeTask: (taskId: string) => void;
}

export const useStartTasksStore = create<StartTasksState>((set) => ({
  taskIds: [],
  addTask: (taskId) =>
    set((state) =>
      state.taskIds.includes(taskId)
        ? state
        : { taskIds: [taskId, ...state.taskIds] },
    ),
  removeTask: (taskId) =>
    set((state) => ({
      taskIds: state.taskIds.filter((id) => id !== taskId),
    })),
}));
