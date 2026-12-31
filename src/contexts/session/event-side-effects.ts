import type { QueryClient } from "@tanstack/react-query";
import { useGoalStore } from "#/stores/goal-store";
import {
  isActionEvent,
  isAgentErrorEvent,
  isAgentStatusConversationStateUpdateEvent,
  isConversationStateUpdateEvent,
  isDisplayableErrorEvent,
  isFullStateConversationStateUpdateEvent,
  isGoalConversationStateUpdateEvent,
  isPlanningFileEditorObservationEvent,
  isStatsConversationStateUpdateEvent,
  isUserMessageEvent,
} from "#/types/agent-server/type-guards";
import type { ErrorClassification } from "@openhands/typescript-client";
import type {
  ExecutionStatus,
  OpenHandsEvent,
} from "#/types/agent-server/core";
import type {
  ConversationErrorEvent,
  ConversationStateUpdateEventStats,
  ServerErrorEvent,
} from "#/types/agent-server/core/events/conversation-state-event";
import type { BaseEvent } from "#/types/agent-server/core/base/event";
import type { MessageEvent } from "#/types/agent-server/core/events/message-event";
import type { ObservationEvent } from "#/types/agent-server/core/events/observation-event";
import type { PlanningFileEditorObservation } from "#/types/agent-server/core/base/observation";
import { handleActionEventCacheInvalidation } from "#/utils/cache-utils";
import { trackError } from "#/utils/error-handler";
import { setConversationState } from "#/utils/conversation-local-storage";

/**
 * Everything a session socket needs from the provider to apply one event's
 * side effects. The main and planning sockets run the same branches over
 * different conversations, so each value names the conversation that socket
 * speaks for instead of the branch hard-coding one of the two.
 */
export interface SessionEventSideEffectContext {
  /** Analytics source for displayable (banner) errors from this socket. */
  errorSource: string;
  /** Analytics source for inline agent errors from this socket. */
  agentErrorSource: string;
  /** Conversation whose optimistic user message this socket may confirm. */
  pendingConversationId: string | null | undefined;
  /** Conversation whose action-event caches this socket invalidates. */
  actionConversationId: string | null | undefined;
  /** Conversation whose execution status this socket reports. */
  stateConversationId: string | null | undefined;
  /** Conversation whose goal status this socket mirrors. */
  goalConversationId: string | null | undefined;
  queryClient: QueryClient;
  setErrorMessage: (
    message: string,
    type?: "connection" | "conversation",
    code?: string | null,
    classification?: ErrorClassification | null,
  ) => void;
  consumeMatchingPendingMessage: (
    conversationId: string,
    content: string,
    event: Pick<BaseEvent, "id" | "timestamp">,
  ) => unknown;
  setExecutionStatus: (conversationId: string, status: ExecutionStatus) => void;
  updateMetricsFromStats: (event: ConversationStateUpdateEventStats) => void;
  /** A normal event means connectivity recovered. */
  handleNonErrorEvent: () => void;
  /** Planning sockets only: a Plan.md edit that should refresh the plan view. */
  onPlanningFileObservation?: (
    event: ObservationEvent<PlanningFileEditorObservation>,
  ) => void;
}

/**
 * Extract the text body of an echoed user `MessageEvent` for matching against
 * the optimistic pending-message queue. The server wraps the original
 * `args.content` string in one or more `TextContent` entries (alongside any
 * `ImageContent` entries for inline images), so concatenating the `text`
 * fields gives us back the exact prompt we sent.
 */
export const extractMessageEventText = (event: MessageEvent): string =>
  event.llm_message.content
    .filter(
      (part): part is { type: "text"; text: string } => part.type === "text",
    )
    .map((part) => part.text)
    .join("");

/**
 * Apply the side effects both session sockets share, for one already-stored
 * event. Callers handle what is specific to their socket (client tools,
 * model switches, the plan view) around this call.
 *
 * The branches are intentionally mirrored across the two sockets: an event on
 * the planning socket still resolves the optimistic message on the main
 * conversation (where the user types), while its execution status belongs to
 * the planning conversation. That is why every conversation id is a parameter
 * rather than derived here.
 */
export const applySessionEventSideEffects = (
  event: OpenHandsEvent,
  ctx: SessionEventSideEffectContext,
): void => {
  // Handle displayable error events - show error banner.
  // AgentErrorEvent errors are displayed inline in the chat, not as banners.
  if (isDisplayableErrorEvent(event)) {
    const errorEvent = event as ConversationErrorEvent | ServerErrorEvent;
    const classification =
      "classification" in errorEvent ? errorEvent.classification : null;
    trackError({
      source: ctx.errorSource,
      metadata: {
        eventId: errorEvent.id,
        errorCode: errorEvent.code,
      },
      classification,
    });
    ctx.setErrorMessage(
      errorEvent.detail,
      "conversation",
      errorEvent.code,
      classification,
    );
  } else {
    ctx.handleNonErrorEvent();
  }

  // LLM errors render inline in the chat (see ErrorEventMessage); track them
  // for analytics but keep them out of the banner above the chat box.
  if (isAgentErrorEvent(event)) {
    trackError({
      source: ctx.agentErrorSource,
      metadata: {
        eventId: event.id,
        toolName: event.tool_name,
        toolCallId: event.tool_call_id,
      },
      classification: event.classification,
    });
  }

  // Clear the optimistic user message when a user message is confirmed.
  // History and live delivery share the same timestamp/identity checks.
  if (isUserMessageEvent(event) && ctx.pendingConversationId) {
    ctx.consumeMatchingPendingMessage(
      ctx.pendingConversationId,
      extractMessageEventText(event),
      event,
    );
    // Clear the draft: the message was successfully delivered.
    setConversationState(ctx.pendingConversationId, { draftMessage: null });
  }

  // Invalidate the caches an ActionEvent touches (workspace files, terminal…).
  if (isActionEvent(event) && ctx.actionConversationId) {
    handleActionEventCacheInvalidation(
      event,
      ctx.actionConversationId,
      ctx.queryClient,
    );
  }

  if (isConversationStateUpdateEvent(event)) {
    if (
      isFullStateConversationStateUpdateEvent(event) &&
      ctx.stateConversationId
    ) {
      ctx.setExecutionStatus(
        ctx.stateConversationId,
        event.value.execution_status,
      );
    }
    if (
      isAgentStatusConversationStateUpdateEvent(event) &&
      ctx.stateConversationId
    ) {
      ctx.setExecutionStatus(ctx.stateConversationId, event.value);
    }
    if (isStatsConversationStateUpdateEvent(event)) {
      ctx.updateMetricsFromStats(event);
    }
    if (isGoalConversationStateUpdateEvent(event) && ctx.goalConversationId) {
      useGoalStore.getState().setStatus(ctx.goalConversationId, event.value);
    }
  }

  if (isPlanningFileEditorObservationEvent(event)) {
    ctx.onPlanningFileObservation?.(event);
  }
};
