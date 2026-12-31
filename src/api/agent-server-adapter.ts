/**
 * Public surface of the agent-server adapter. Consumers keep importing from
 * here; the implementation lives in sibling modules:
 *
 * - `runtime-services`        what a server reports about itself, and its suffixes
 * - `agent-settings`          settings -> agent-settings / conversation-settings
 * - `conversation-requests`   settings -> POST /api/conversations payloads
 * - `conversation-projection` wire conversation -> what the UI renders
 * - `agent-server-hooks`      hooks.json -> the hooks dialog's view
 */

export * from "./agent-server-hooks";
export * from "./agent-settings";
export * from "./conversation-projection";
export * from "./conversation-requests";
export * from "./runtime-services";

export {
  ACP_SERVER_TAG_KEY,
  CLIENT_SOURCE_TAG_KEY,
  AGENT_CANVAS_SOURCE,
  AUTOMATION_TRIGGER_TAG_KEY,
  AUTOMATION_ID_TAG_KEY,
  AUTOMATION_NAME_TAG_KEY,
  AUTOMATION_RUN_ID_TAG_KEY,
  AUTOMATION_TAG_KEYS,
  RESERVED_CONVERSATION_TAG_KEYS,
  PRIORITY_CONVERSATION_TAG_KEYS,
  getDisplayConversationTags,
} from "./conversation-tags";
