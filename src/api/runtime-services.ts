/**
 * What the connected agent server reports about itself: runtime services,
 * deployment mode, and the system-prompt suffixes the runtime needs.
 */

import { ServerClient } from "@openhands/typescript-client/clients";
import { getAgentServerClientOptions } from "./agent-server-client-options";
import { getCachedAgentServerInfo } from "./agent-server-compatibility";
import type { AgentServerInfo } from "./agent-server-compatibility";

/**
 * Shape of the runtime services info served by Agent Canvas backends in
 * `/server_info.runtime_services`. All URLs are written from the agent's point of
 * view, not the browser's. The block is rendered into the agent's system prompt
 * via `AgentContext.system_message_suffix` so the agent knows what's reachable
 * from inside its sandbox without having to probe.
 */
export interface RuntimeServicesInfo {
  mode?: string;
  agent_host_alias?: string;
  services?: {
    agent_server?: { description?: string; url_from_agent?: string };
    ingress?: { description?: string; url_from_agent?: string };
    frontend?: {
      kind?: "vite" | "static";
      description?: string;
      url_from_agent?: string;
    };
    // `vite` is the legacy key name for the frontend entry, accepted for
    // one release while older dev-stack launchers may still emit it.
    vite?: { description?: string; url_from_agent?: string };
    automation?: {
      description?: string;
      url_from_agent?: string;
      api_prefix?: string;
      docs_url?: string;
      openapi_url?: string;
      auth_env_var?: string;
    };
  };
}

export function parseRuntimeServicesInfo(
  value: unknown,
): RuntimeServicesInfo | null {
  if (typeof value === "string") {
    const raw = value.trim();
    if (!raw) return null;
    try {
      return parseRuntimeServicesInfo(JSON.parse(raw));
    } catch {
      return null;
    }
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }

  const parsed = value as RuntimeServicesInfo;
  if (!parsed.services || typeof parsed.services !== "object") return null;
  return parsed;
}

export async function fetchBackendServerInfo(): Promise<AgentServerInfo | null> {
  let clientOptions: ReturnType<typeof getAgentServerClientOptions>;
  try {
    clientOptions = getAgentServerClientOptions({ timeout: 3000 });
  } catch {
    return null;
  }

  const cached = getCachedAgentServerInfo({ host: clientOptions.host });
  if (cached) return cached;

  try {
    return (await new ServerClient(
      clientOptions,
    ).getServerInfo()) as AgentServerInfo;
  } catch {
    return null;
  }
}

/** Whether start requests accept `agent_launch_additions.llm_profile_ref`. */
export async function backendSupportsLaunchLlmOverride(): Promise<boolean> {
  const serverInfo = await fetchBackendServerInfo();
  return (
    serverInfo?.capabilities?.includes("agent_launch_pipeline_v1") ?? false
  );
}

export async function fetchBackendExecutionRuntime(): Promise<
  AgentServerInfo["execution_runtime"]
> {
  const serverInfo = await fetchBackendServerInfo();
  return serverInfo?.execution_runtime;
}

/**
 * Return the deployment mode from the runtime services info, e.g. "docker",
 * "dev:automation", etc. Returns `null` when no runtime info is supplied.
 */
export function getDeploymentMode(
  runtimeServicesInfo?: RuntimeServicesInfo | null,
): string | null {
  return runtimeServicesInfo?.mode ?? null;
}

/**
 * Render the runtime services info into a markdown block suitable for
 * appending to the system prompt via `AgentContext.system_message_suffix`.
 *
 * Returns `undefined` when no runtime info is available, so callers can safely
 * omit the field when the selected backend does not advertise runtime services.
 */
export function buildRuntimeServicesSystemSuffix(
  runtimeServicesInfo?: RuntimeServicesInfo | null,
): string | undefined {
  const info = parseRuntimeServicesInfo(runtimeServicesInfo);
  if (!info?.services) return undefined;

  const lines: string[] = [];
  lines.push("<RUNTIME_SERVICES>");
  if (info.mode) {
    lines.push(
      `You are running inside an agent-canvas dev stack started in '${info.mode}' mode.`,
    );
  } else {
    lines.push("You are running inside an agent-canvas dev stack.");
  }
  lines.push(
    "The following services are reachable from your sandbox. URLs are written",
    "from your point of view (i.e., as you should curl/fetch them).",
    "",
  );

  const { agent_server, ingress, automation } = info.services;
  const { frontend } = info.services;

  if (agent_server?.url_from_agent) {
    lines.push(
      `* Agent Server (you): ${agent_server.url_from_agent}`,
      `    ${agent_server.description ?? "The agent-server hosting your tool calls."}`,
    );
  }
  if (ingress?.url_from_agent) {
    lines.push(
      `* Ingress: ${ingress.url_from_agent}`,
      `    ${ingress.description ?? "Unified entry point for browser-facing traffic."}`,
    );
  }
  if (frontend?.url_from_agent) {
    lines.push(
      `* Frontend: ${frontend.url_from_agent}`,
      `    ${frontend.description ?? "Frontend dev server."}`,
    );
  }
  if (automation?.url_from_agent) {
    lines.push(
      `* Automation backend: ${automation.url_from_agent}`,
      `    ${automation.description ?? "OpenHands Automations service."}`,
    );
    if (automation.docs_url) {
      lines.push(`    Docs:    ${automation.docs_url}`);
    }
    if (automation.openapi_url) {
      lines.push(`    OpenAPI: ${automation.openapi_url}`);
    }
    if (automation.auth_env_var) {
      // X-Session-API-Key is the local convention shared by the agent-server
      // and automation backend (see openhands-automation auth.py).
      lines.push(
        `    Auth:    header 'X-Session-API-Key: $${automation.auth_env_var}'`,
      );
    }
  } else {
    lines.push(
      "* Automation backend: not running in this dev mode (skip /api/automation calls).",
    );
  }

  // Anchor the "don't guess" warning to the actual agent-server URL for
  // this stack instead of a hardcoded port. The agent-server listens on
  // different ports across dev modes, and baking the wrong port into the
  // system prompt is exactly the kind of confusion this block is meant to
  // prevent.
  const agentServerUrl = agent_server?.url_from_agent;
  lines.push(
    "",
    "Trust this block over guessing: do not assume any other URLs are running.",
  );
  if (agentServerUrl) {
    lines.push(
      `In particular, ${agentServerUrl} inside your sandbox is the Agent Server`,
      "you are running inside of — NOT the automation backend.",
    );
  }
  lines.push("</RUNTIME_SERVICES>");

  return lines.join("\n");
}

/**
 * System-message instruction appended when the user enables "Run on first
 * message" for the Model Router. With an active meta-profile the
 * agent-server attaches the ``route_task_to_model`` tool; this suffix tells
 * the agent to call it with the *first* user message before doing anything
 * else, so the opening request is always routed to the classifier-selected
 * model. Subsequent messages are left to the agent's own judgment.
 *
 * Only emitted when ``runAtStart`` is on AND a meta-profile is active
 * (``hasActiveRouter``): with no active meta-profile the agent-server does
 * not attach ``route_task_to_model``, so emitting the instruction would tell
 * the agent to call a tool it does not have. Gating here — inside the single
 * suffix builder that every launch path funnels through — keeps behavior
 * consistent regardless of how the toggle was persisted, so a stale ``true``
 * (e.g. the active profile was just deleted) can never reach the prompt.
 *
 * Returns `undefined` when disabled so no prompt noise is added — the default
 * "everything works as normal" path is byte-identical to before.
 */
export function buildRouterAtStartSystemSuffix(
  runAtStart: boolean,
  hasActiveRouter: boolean,
): string | undefined {
  if (!runAtStart || !hasActiveRouter) return undefined;
  return [
    "<ROUTE_AT_CONVERSATION_START>",
    "Before responding to the FIRST user message of this conversation, call",
    "the `route_task_to_model` tool with that user message so the active",
    "Model Router selects the appropriate model. After the router switches",
    "the model, continue handling the user's request with the switched",
    "model. Apply this only to the very first user message; do not route",
    "subsequent messages this way.",
    "</ROUTE_AT_CONVERSATION_START>",
  ].join("\n");
}
