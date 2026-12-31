import { create } from "zustand";
import {
  abortStreamingSlot,
  appendStreamingDeltas,
  clearStreamingSlots,
  handleEventForUI,
  handleEventsForUI,
  openStreamingSlot,
  type StreamingSlotMeta,
  type UIEvent,
} from "#/utils/handle-event-for-ui";
import type {
  DeltaFrame,
  ItemStartedFrame,
} from "#/types/agent-server/session-frames";

export type OHEvent = UIEvent;

const getEventId = (event: OHEvent): string | number | undefined =>
  "id" in event ? event.id : undefined;

const getEventTimestamp = (event: OHEvent): string | undefined =>
  "timestamp" in event ? event.timestamp : undefined;

/**
 * Compare two events by timestamp for sorting.
 * Events without timestamps are placed at the end.
 */
const compareEventsByTimestamp = (a: OHEvent, b: OHEvent): number => {
  const timestampA = getEventTimestamp(a);
  const timestampB = getEventTimestamp(b);

  // Events without timestamps go to the end
  if (!timestampA && !timestampB) return 0;
  if (!timestampA) return 1;
  if (!timestampB) return -1;

  // Compare instants, not text: `Z` and an explicit offset describe the same
  // moment in different strings, and `localeCompare` orders them by collation
  // rules rather than chronology.
  const timeA = Date.parse(timestampA);
  const timeB = Date.parse(timestampB);
  if (Number.isNaN(timeA) || Number.isNaN(timeB)) {
    // Unparseable timestamps still need a total order.
    return timestampA < timestampB ? -1 : timestampA > timestampB ? 1 : 0;
  }
  return timeA - timeB;
};

/** Whether `left` names an instant before `right`. */
const isEarlierTimestamp = (left: string, right: string): boolean => {
  const leftTime = Date.parse(left);
  const rightTime = Date.parse(right);
  if (Number.isNaN(leftTime) || Number.isNaN(rightTime)) {
    return left < right;
  }
  return leftTime < rightTime;
};

/**
 * Check if the new event needs sorting (i.e., it's out of order).
 * Returns true if the new event's timestamp is earlier than the last event's timestamp.
 */
const needsSorting = (events: OHEvent[], newEvent: OHEvent): boolean => {
  const newTimestamp = getEventTimestamp(newEvent);
  if (!newTimestamp) return false;

  // The tail may be a timestamp-less streaming slot; scan back to the last
  // event that actually has one instead of giving up and appending out of
  // order.
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const lastTimestamp = getEventTimestamp(events[index]);
    if (lastTimestamp) {
      return isEarlierTimestamp(newTimestamp, lastTimestamp);
    }
  }
  return false;
};

export interface EventState {
  events: OHEvent[];
  /**
   * Ids of the events in `events`. The store owns this instance and adds to it
   * in place; it is replaced only when the store is reset or restored from the
   * conversation cache. Treat it as read-only.
   */
  eventIds: Set<string | number>;
  uiEvents: OHEvent[];
  /**
   * The conversation whose events currently populate the store. The store is
   * global (not keyed by conversation), so the conversation route uses this to
   * tell a genuine conversation switch apart from a remount of the *same*
   * conversation (e.g. navigating to Settings and back) — only the former
   * should clear the accumulated events.
   */
  loadedConversationId: string | null;
  addEvent: (event: OHEvent) => void;
  /**
   * Bulk-insert events. Used for the initial REST history load and for
   * "scroll up to load older" pagination. Newly-added events are de-duped
   * against the existing store and the combined list is re-sorted by
   * timestamp so older pages drop into the correct position.
   */
  addEvents: (events: OHEvent[]) => void;
  /**
   * Clear all events. Also resets `loadedConversationId` to `null` so the
   * store never claims to hold a conversation whose events have been wiped —
   * the invariant (`loadedConversationId` reflects the conversation whose
   * events are in the arrays) holds even for a standalone clear.
   */
  clearEvents: () => void;
  /**
   * Atomically clear all events and record which conversation is now loaded.
   * Collapsing the reset and the bookkeeping into a single `set` keeps the
   * store invariant enforced at the boundary, rather than relying on every
   * call-site to invoke a clear and a `loadedConversationId` setter in the
   * right order.
   */
  clearEventsForConversation: (conversationId: string | null) => void;
  /**
   * Streaming slots. They live only in `uiEvents`: nothing reads `events` for
   * provisional text, and keeping them out means their id — which is the id
   * the durable event will carry — can never be mistaken for one already seen
   * and dedupe the real message away.
   */
  openStreamingSlot: (
    frame: ItemStartedFrame,
    meta?: StreamingSlotMeta,
  ) => void;
  appendStreamingDeltas: (
    frames: DeltaFrame[],
    meta?: StreamingSlotMeta,
  ) => void;
  abortStreamingSlot: (itemId: string, attempt?: number) => void;
  /** Discard every open slot for one socket (on connect and disconnect). */
  clearStreamingSlots: (isFromPlanningAgent?: boolean) => void;
}

/**
 * The id index the store is created with. `getInitialState()` hands this exact
 * instance back to anyone who resets the store (the test harness does, after
 * every test), so it must stay empty: the first write copies it into a set the
 * store owns and mutates from then on.
 */
const PRISTINE_EVENT_IDS = new Set<string | number>();

/**
 * The set to write into. Copying the pristine set once per conversation load
 * keeps each durable event O(1) instead of O(ids seen so far).
 */
const writableEventIds = (
  eventIds: Set<string | number>,
): Set<string | number> =>
  eventIds === PRISTINE_EVENT_IDS ? new Set(eventIds) : eventIds;

const appendEvent = (state: EventState, event: OHEvent): EventState => {
  const eventId = getEventId(event);

  // Deduplicate: skip if event with same id already exists (O(1) lookup)
  if (eventId !== undefined && state.eventIds.has(eventId)) {
    return state;
  }

  const eventIds = writableEventIds(state.eventIds);
  if (eventId !== undefined) {
    eventIds.add(eventId);
  }

  return {
    ...state,
    events: [...state.events, event],
    eventIds,
    uiEvents: handleEventForUI(event, state.uiEvents),
  };
};

const sortEventState = (state: EventState): EventState => ({
  ...state,
  events: [...state.events].sort(compareEventsByTimestamp),
  uiEvents: [...state.uiEvents].sort(compareEventsByTimestamp),
});

const applyAddEvent = (state: EventState, event: OHEvent): EventState => {
  const next = appendEvent(state, event);
  if (next === state) {
    return state;
  }

  if (
    !needsSorting(state.events, event) &&
    !needsSorting(state.uiEvents, event)
  ) {
    return next;
  }

  return sortEventState(next);
};

interface CachedConversationEvents {
  events: OHEvent[];
  eventIds: Set<string | number>;
  uiEvents: OHEvent[];
}

// Keep a few recently viewed conversations in memory so switching back is
// instant instead of forcing a full REST refetch. Insertion order is the LRU
// order (Map preserves it); the oldest entry is evicted past the cap.
const MAX_CACHED_CONVERSATIONS = 5;
const conversationEventCache = new Map<string, CachedConversationEvents>();

const cacheConversationEvents = (
  conversationId: string,
  state: Pick<EventState, "events" | "eventIds" | "uiEvents">,
) => {
  conversationEventCache.delete(conversationId);
  conversationEventCache.set(conversationId, {
    events: state.events,
    eventIds: state.eventIds,
    uiEvents: state.uiEvents,
  });
  while (conversationEventCache.size > MAX_CACHED_CONVERSATIONS) {
    const oldest = conversationEventCache.keys().next().value;
    if (oldest === undefined) break;
    conversationEventCache.delete(oldest);
  }
};

export const useEventStore = create<EventState>()((set) => ({
  events: [],
  // The pristine instance: never written to, so a store reset restores an
  // empty index. `appendEvent`/`addEvents` copy it on the first write.
  eventIds: PRISTINE_EVENT_IDS,
  uiEvents: [],
  loadedConversationId: null,
  addEvent: (event: OHEvent) => set((state) => applyAddEvent(state, event)),
  addEvents: (incoming: OHEvent[]) =>
    set((state) => {
      if (incoming.length === 0) return state;

      const eventIds = writableEventIds(state.eventIds);
      const events = [...state.events];
      const added: OHEvent[] = [];
      let needsSort = false;

      for (const event of incoming) {
        const eventId = getEventId(event);
        if (eventId !== undefined) {
          if (eventIds.has(eventId)) continue;
          eventIds.add(eventId);
        }
        if (
          !needsSort &&
          (needsSorting(events, event) || needsSorting(state.uiEvents, event))
        ) {
          needsSort = true;
        }
        events.push(event);
        added.push(event);
      }

      if (added.length === 0) {
        return state;
      }

      const next = {
        ...state,
        events,
        eventIds,
        // One copy for the whole page instead of one per event.
        uiEvents: handleEventsForUI(added, state.uiEvents),
      };
      // A batch that arrives in order needs no O(N log N) re-sort.
      return needsSort ? sortEventState(next) : next;
    }),
  clearEvents: () =>
    set(() => {
      conversationEventCache.clear();
      return {
        events: [],
        eventIds: new Set(),
        uiEvents: [],
        loadedConversationId: null,
      };
    }),
  clearEventsForConversation: (conversationId: string | null) =>
    set((state) => {
      if (
        state.loadedConversationId &&
        state.loadedConversationId !== conversationId
      ) {
        cacheConversationEvents(state.loadedConversationId, state);
      }
      const cached = conversationId
        ? conversationEventCache.get(conversationId)
        : undefined;
      if (cached) {
        conversationEventCache.delete(conversationId!);
        return {
          events: cached.events,
          eventIds: cached.eventIds,
          uiEvents: cached.uiEvents,
          loadedConversationId: conversationId,
        };
      }
      return {
        events: [],
        eventIds: new Set(),
        uiEvents: [],
        loadedConversationId: conversationId,
      };
    }),
  openStreamingSlot: (frame: ItemStartedFrame, meta: StreamingSlotMeta = {}) =>
    set((state) => {
      // Symmetric with `appendStreamingDeltas`: the durable event being in
      // the store means the stream is over, and a slot opened now could never
      // be retired — `appendEvent` dedupes the durable frame before
      // `handleEventForUI` could replace it.
      if (state.eventIds.has(frame.item_id)) {
        return state;
      }
      const uiEvents = openStreamingSlot(frame, state.uiEvents, meta);
      return uiEvents === state.uiEvents ? state : { ...state, uiEvents };
    }),
  appendStreamingDeltas: (frames: DeltaFrame[], meta: StreamingSlotMeta = {}) =>
    set((state) => {
      const uiEvents = appendStreamingDeltas(frames, state.uiEvents, {
        ...meta,
        // The durable event carries the item's id, so seeing it means the
        // stream is over and a straggling delta must not reopen it.
        isFinished: (itemId) => state.eventIds.has(itemId),
      });
      return uiEvents === state.uiEvents ? state : { ...state, uiEvents };
    }),
  abortStreamingSlot: (itemId: string, attempt?: number) =>
    set((state) => {
      const uiEvents = abortStreamingSlot(itemId, state.uiEvents, attempt);
      return uiEvents === state.uiEvents ? state : { ...state, uiEvents };
    }),
  clearStreamingSlots: (isFromPlanningAgent = false) =>
    set((state) => {
      const uiEvents = clearStreamingSlots(state.uiEvents, isFromPlanningAgent);
      return uiEvents === state.uiEvents ? state : { ...state, uiEvents };
    }),
}));

// In dev builds, expose the store on `window` so that fixture/preview
// scripts (e.g. .pr/issue-132 demo capture) can inject synthetic events
// without round-tripping through the agent-server. Tree-shaken in
// production builds via `import.meta.env.DEV`.
if (
  typeof window !== "undefined" &&
  typeof import.meta !== "undefined" &&
  (import.meta as { env?: { DEV?: boolean } }).env?.DEV
) {
  (
    window as unknown as { __OH_EVENT_STORE__?: typeof useEventStore }
  ).__OH_EVENT_STORE__ = useEventStore;
}
