import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { useGoalStore } from "#/stores/goal-store";

interface PendingToolResult {
  prefix: string;
  result: unknown;
}

const pendingResults = new Map<string, PendingToolResult[]>();
const flushing = new Set<string>();

async function send(
  conversationId: string,
  { prefix, result }: PendingToolResult,
): Promise<void> {
  await AgentServerConversationService.sendMessage(conversationId, {
    role: "user",
    content: [{ type: "text", text: `${prefix}${JSON.stringify(result)}` }],
  });
}

async function flush(conversationId: string): Promise<void> {
  if (flushing.has(conversationId)) return;
  flushing.add(conversationId);
  try {
    const queued = pendingResults.get(conversationId) ?? [];
    pendingResults.delete(conversationId);
    for (let index = 0; index < queued.length; index += 1) {
      // A new goal may have started while an earlier result was sending.
      if (
        useGoalStore.getState().statusByConversation[conversationId]?.active
      ) {
        pendingResults.set(conversationId, queued.slice(index));
        return;
      }
      await send(conversationId, queued[index]);
    }
  } finally {
    flushing.delete(conversationId);
  }
}

useGoalStore.subscribe((state, previous) => {
  for (const [conversationId, status] of Object.entries(
    state.statusByConversation,
  )) {
    if (
      previous.statusByConversation[conversationId]?.active &&
      !status?.active &&
      pendingResults.has(conversationId)
    ) {
      void flush(conversationId);
    }
  }
});

/**
 * Hand a client tool's outcome back to the agent.
 *
 * Client tools are acknowledged by the agent-server before the browser does any
 * work, so a prefixed `user` message is the only result channel. Sending it
 * runs the agent, which relays the outcome in its next turn; the chat hides the
 * raw message (see `should-render-event.ts`).
 *
 * The agent-server cancels an active `/goal` loop on any inbound message, so
 * outcomes are queued until the goal ends instead of being dropped.
 */
export async function postClientToolResult(
  conversationId: string,
  prefix: string,
  result: unknown,
): Promise<void> {
  const goalStatus =
    useGoalStore.getState().statusByConversation[conversationId];
  if (goalStatus?.active) {
    const queue = pendingResults.get(conversationId) ?? [];
    queue.push({ prefix, result });
    pendingResults.set(conversationId, queue);
    return;
  }

  await send(conversationId, { prefix, result });
}
