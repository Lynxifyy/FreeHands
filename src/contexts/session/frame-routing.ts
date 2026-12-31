import { useEventStore } from "#/stores/use-event-store";
import { useErrorMessageStore } from "#/stores/error-message-store";
import {
  asSessionFrame,
  type SessionFrame,
} from "#/types/agent-server/session-frames";
import type { StreamingDeltaBatcher } from "#/utils/streaming-delta-batcher";

export interface RouteSessionFrameOptions {
  /** This socket's delta batcher; null until the connection creates one. */
  batcher: StreamingDeltaBatcher | null;
  /** Report a durable frame's `seq` to this socket's resume cursor. */
  advanceCursor: (seq: number) => void;
  slotMeta?: { isFromPlanningAgent?: boolean };
  /** The server's first frame; it is only sent after authentication. */
  onSync?: () => void;
}

/**
 * Route one frame of `/sockets/session/{id}`.
 *
 * Progress frames (`item_started` / `delta` / `item_aborted`) are applied to
 * the streaming slot here and produce no event. Durable and transient frames
 * are unwrapped and returned for the caller's normal event handling; a durable
 * frame also advances the resume cursor and stamps its `seq` on the event, so
 * the UI can place a slot relative to it.
 */
export const routeSessionFrame = (
  raw: unknown,
  { batcher, advanceCursor, slotMeta = {}, onSync }: RouteSessionFrameOptions,
): unknown | null => {
  const frame: SessionFrame | null = asSessionFrame(raw);
  if (!frame) {
    return null;
  }

  if (frame.type === "delta") {
    batcher?.enqueue(frame);
    return null;
  }

  // Nothing else may overtake text that was streamed ahead of it.
  batcher?.flush();

  switch (frame.type) {
    case "item_started":
      useEventStore.getState().openStreamingSlot(frame, slotMeta);
      return null;
    case "item_aborted":
      // Nothing durable is coming to supersede the provisional text.
      useEventStore.getState().abortStreamingSlot(frame.item_id, frame.attempt);
      return null;
    case "durable":
      advanceCursor(frame.seq);
      return { ...frame.event, seq: frame.seq };
    case "transient":
      return frame.event;
    case "error":
      // The server answers a rejected inbound message with an ErrorFrame and
      // keeps the socket open ("not worth dropping over"), so there is no
      // reconnect and nothing else will ever surface this to the user.
      useErrorMessageStore
        .getState()
        .setErrorMessage(frame.detail, "conversation", frame.code);
      return null;
    case "sync":
      onSync?.();
      return null;
    default:
      return null;
  }
};
