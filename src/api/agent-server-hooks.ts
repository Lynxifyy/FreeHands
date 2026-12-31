/** The hooks dialog's view of a workspace's hooks.json: SDK-shaped, in event order. */

import { HOOK_EVENT_FIELDS, HookType } from "@openhands/typescript-client";
import type { HookConfig } from "@openhands/typescript-client";
import { GetHooksResponse } from "./conversation-service/agent-server-conversation-service.types";

export function emptyHooksResponse(): GetHooksResponse {
  return { hooks: [] };
}

/** The hooks dialog's events: a workspace's configured events in SDK order. */
export function toHooksResponse(
  hookConfig: HookConfig | null,
): GetHooksResponse {
  if (!hookConfig) return emptyHooksResponse();
  return {
    hooks: [...HOOK_EVENT_FIELDS]
      .filter((eventType) => hookConfig[eventType]?.length)
      .map((eventType) => ({
        event_type: eventType,
        matchers: hookConfig[eventType].map(({ matcher, hooks }) => ({
          // The SDK's own defaults for fields a hooks.json may omit.
          matcher: matcher ?? "*",
          hooks: hooks.map((hook) => {
            // `prompt` and `system_prompt` reach Canvas over the wire but lag in
            // the client's HookDefinition; the server sends them as null when absent.
            const wireHook = hook as typeof hook & {
              prompt?: string | null;
              system_prompt?: string | null;
            };
            return {
              type: hook.type ?? HookType.COMMAND,
              command: hook.command,
              prompt: wireHook.prompt ?? undefined,
              system_prompt: wireHook.system_prompt ?? undefined,
              timeout: hook.timeout,
              async: hook.async,
            };
          }),
        })),
      })),
  };
}
