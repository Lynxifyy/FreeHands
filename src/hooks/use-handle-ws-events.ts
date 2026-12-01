import React from "react";
import { generateAgentStateChangeEvent } from "#/services/agent-state-service";
import { AgentState } from "#/types/agent-state";
import { displayErrorToast } from "#/utils/custom-toast-handlers";
import { useEventStore } from "#/stores/use-event-store";
import { useSendMessage } from "#/hooks/use-send-message";
import {
  isAgentErrorEvent,
  isAgentServerEvent,
} from "#/types/agent-server/type-guards";

interface ServerError {
  error: boolean | string;
  message: string;
  [key: string]: unknown;
}

const isServerError = (data: object): data is ServerError => "error" in data;

const isTypedErrorEvent = (
  event: object,
): event is { type: "error"; message?: unknown } =>
  "type" in event && event.type === "error";

/** Events loaded from REST history carry the time they originally happened. */
function eventTime(event: object): number | null {
  const candidate = event as { timestamp?: unknown; created_at?: unknown };
  const value =
    typeof candidate.timestamp === "string"
      ? candidate.timestamp
      : typeof candidate.created_at === "string"
        ? candidate.created_at
        : null;
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

export const useHandleWSEvents = () => {
  const { send } = useSendMessage();
  const events = useEventStore((state) => state.events);
  const loadedConversationId = useEventStore(
    (state) => state.loadedConversationId,
  );
  // Several frames can land in one render batch, so the effect must inspect
  // every event appended since the last run instead of only the tail. A
  // shrinking list means the store was cleared for a conversation switch.
  const lastProcessedIndexRef = React.useRef(0);
  // History is replayed through the same store as live frames. A historical
  // "max iterations" error must not send another PAUSED event, so only
  // side-effect on events that happened after this hook mounted.
  const mountedAtRef = React.useRef(0);

  // A conversation switch replaces the event list; treat everything loaded for
  // the new conversation as history rather than live side-effect work.
  React.useEffect(() => {
    if (!loadedConversationId) return;
    lastProcessedIndexRef.current = 0;
    mountedAtRef.current = Date.now();
  }, [loadedConversationId]);

  React.useEffect(() => {
    if (mountedAtRef.current === 0) {
      mountedAtRef.current = Date.now();
    }
    if (events.length < lastProcessedIndexRef.current) {
      lastProcessedIndexRef.current = 0;
    }
    if (events.length === lastProcessedIndexRef.current) {
      return;
    }

    const newEvents = events.slice(lastProcessedIndexRef.current);
    lastProcessedIndexRef.current = events.length;

    for (const event of newEvents) {
      const happenedAt = eventTime(event);
      // History belongs to a named conversation; a bare event list is still
      // the live stream (and what tests and early mounts see).
      if (
        Boolean(loadedConversationId) &&
        happenedAt !== null &&
        happenedAt < mountedAtRef.current - 60_000
      ) {
        continue;
      }

      // V1 agent errors are surfaced inline in the chat log (and via the error
      // banner), so don't double-notify with a toast.
      if (isAgentServerEvent(event) && isAgentErrorEvent(event)) {
        continue;
      }

      if (isServerError(event)) {
        if (event.error_code === 401) {
          displayErrorToast("Session expired.");
          continue;
        }

        if (typeof event.error === "string") {
          displayErrorToast(event.error);
        } else {
          displayErrorToast(event.message);
        }
        continue;
      }

      if (isTypedErrorEvent(event)) {
        const message: string = `${event.message ?? ""}`;
        if (message.startsWith("Agent reached maximum")) {
          // We set the agent state to paused here - if the user clicks resume, it auto updates the max iterations
          send(generateAgentStateChangeEvent(AgentState.PAUSED));
        }
      }
    }
  }, [events, send]);
};
