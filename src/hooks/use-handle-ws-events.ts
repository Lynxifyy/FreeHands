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

export const useHandleWSEvents = () => {
  const { send } = useSendMessage();
  const events = useEventStore((state) => state.events);
  // Several frames can land in one render batch, so the effect must inspect
  // every event appended since the last run instead of only the tail. A
  // shrinking list means the store was cleared for a conversation switch.
  const lastProcessedIndexRef = React.useRef(0);

  React.useEffect(() => {
    if (events.length < lastProcessedIndexRef.current) {
      lastProcessedIndexRef.current = 0;
    }
    if (events.length === lastProcessedIndexRef.current) {
      return;
    }

    const newEvents = events.slice(lastProcessedIndexRef.current);
    lastProcessedIndexRef.current = events.length;

    for (const event of newEvents) {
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
