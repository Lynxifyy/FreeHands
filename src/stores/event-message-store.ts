import { create } from "zustand";

type SubmittedEventId = string | number;

interface EventMessageState {
  submittedEventIds: SubmittedEventId[];
}

interface EventMessageStore extends EventMessageState {
  addSubmittedEventId: (id: SubmittedEventId) => void;
  removeSubmittedEventId: (id: SubmittedEventId) => void;
}

export const useEventMessageStore = create<EventMessageStore>((set) => ({
  submittedEventIds: [],
  addSubmittedEventId: (id) =>
    set((state) => {
      if (state.submittedEventIds.includes(id)) return state;
      // Confirmations are short-lived; cap the list so a long session cannot
      // grow it without bound if an id is never explicitly removed.
      return {
        submittedEventIds: [...state.submittedEventIds, id].slice(-100),
      };
    }),
  removeSubmittedEventId: (id) =>
    set((state) => ({
      submittedEventIds: state.submittedEventIds.filter(
        (eventId) => eventId !== id,
      ),
    })),
}));
