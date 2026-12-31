/**
 * Builds the `POST /api/conversations` payloads: agent settings, workspace,
 * initial message, tags, secrets, plan mode and the encrypted-settings
 * variants used when a subscription profile supplies the LLM key.
 */

import {
  DEFAULT_MAX_ITERATIONS,
  DOCKER_EXECUTION_WORKING_DIR,
  buildAgentContext,
  buildConfiguredAgentSettings,
  buildConfiguredConversationSettings,
  buildGitIdentitySystemSuffix,
  buildInitialMessage,
  buildNormalizedLlmSettings,
  getAcpServerTag,
  getConversationConfirmationPolicy,
  getConversationSecurityAnalyzer,
  hasEncryptedMcpSecrets,
  isAcpAgent,
  isPlainRecord,
  resolveMaxIterations,
  toRecord,
  type AgentSettingsPayload,
  type InitialMessagePayload,
  type SettingsRecord,
  type WorkspacePayload,
} from "./agent-settings";
import {
  buildRuntimeServicesSystemSuffix,
  fetchBackendServerInfo,
  parseRuntimeServicesInfo,
  type RuntimeServicesInfo,
} from "./runtime-services";
import type { HookConfig } from "@openhands/typescript-client";
import { AgentKind, Settings, SettingsValue } from "#/types/settings";
import { getEffectiveLocalBackend } from "./backend-registry/active-store";
import { buildAuthHeaders } from "./backend-registry/auth";
import {
  ACP_SERVER_TAG_KEY,
  CLIENT_SOURCE_TAG_KEY,
  AGENT_CANVAS_SOURCE,
} from "./conversation-tags";
import { PluginSpec } from "./conversation-service/agent-server-conversation-service.types";
import { buildAutomationSetupModeTags } from "#/utils/automation-draft-tags";
import SettingsService from "./settings-service/settings-service.api";
import { SecretsService } from "./secrets-service";
import HooksService from "./hooks-service";
import MetaProfilesService from "./meta-profiles-service/meta-profiles-service.api";
import LLMSubscriptionService from "./llm-subscription-service";
import { isSubscriptionLlmConfig } from "#/constants/llm-subscription";
import {
  CANVAS_UI_CLIENT_TOOL,
  CANVAS_UI_CLIENT_TOOL_NAME,
  LEGACY_CANVAS_UI_TOOL_NAME,
} from "./canvas-ui-client-tool";
import {
  LAUNCH_CHILD_CONVERSATION_CLIENT_TOOL,
  LAUNCH_CHILD_CONVERSATION_TOOL_NAME,
} from "./launch-child-conversation-client-tool";
import { AUTOMATION_FORM_UPDATE_CLIENT_TOOL } from "./automation-form-client-tool";
import { REQUEST_SECRET_CLIENT_TOOL } from "./request-secret-client-tool";
import { CODE_CRITIQUE_CLIENT_TOOL } from "./code-critique-client-tool";
import { CONNECT_DISCORD_CLIENT_TOOL } from "./connect-discord-client-tool";
import {
  buildPlanPath,
  LOCAL_PLANNER_PARENT_TAG_KEY,
  PLAN_STRUCTURE_TEXT,
  PLANNING_AGENT_INSTRUCTION,
  PLANNING_FILE_EDITOR_TOOL_NAME,
  PLANNING_SYSTEM_PROMPT_FILENAME,
} from "#/utils/plan-file";
import type { AgentServerInfo } from "./agent-server-compatibility";
import type { ClientToolSpec } from "./canvas-ui-client-tool";
import type { SkillEnablement } from "#/utils/skill-enablement";

interface LookupSecret {
  kind: "LookupSecret";
  url: string;
  headers?: Record<string, string>;
  description?: string;
}

/** A custom secret's public identity — name + optional description, no value. */
export type CustomSecretInput = { name: string; description?: string };

type StartConversationPayloadBase = Record<string, unknown> & {
  workspace: WorkspacePayload;
  confirmation_policy: SettingsRecord;
  security_analyzer?: SettingsRecord;
  initial_message?: InitialMessagePayload;
  max_iterations: number;
  stuck_detection: true;
  autotitle: boolean;
  title_llm_profile?: string;
  worktree: boolean;
  secrets_encrypted?: true;
  conversation_id?: string;
  parent_conversation_id?: string;
  secrets?: Record<string, LookupSecret>;
  tags?: Record<string, string>;
  client_tools: ClientToolSpec[];
  tool_module_qualnames?: Record<string, string>;
};

type AgentSettingsStartConversationPayload = StartConversationPayloadBase & {
  // Omitted when launching via ``agent_profile_id`` — the two are mutually
  // exclusive agent sources; the server resolves the profile server-side.
  agent_settings?: AgentSettingsPayload;
  agent_profile_id?: string;
  agent_launch_additions?: {
    // Appended to the profile-resolved agent's system-message suffix.
    system_message_suffix_append?: string;
    // Runs the profile with this LLM profile instead of its own.
    llm_profile_ref?: string;
  };
  agent?: never;
};

// The local planner bypasses agent assembly entirely and sends a raw agent
// spec, so neither of the two managed agent sources applies.
type RawAgentStartConversationPayload = StartConversationPayloadBase & {
  agent: SettingsRecord;
  agent_settings?: never;
  agent_profile_id?: never;
  parent_conversation_id?: string;
};

export interface StartConversationOptions {
  settings: Settings;
  query?: string;
  automationSetup?: boolean;
  automationSetupTags?: Record<string, string>;
  conversationInstructions?: string;
  plugins?: PluginSpec[];
  conversationId?: string;
  // Links the new conversation to an existing one as its child. The
  // agent-server requires the parent to exist and to share this
  // conversation's requested `workspace.working_dir` (software-agent-sdk
  // #4188, agent-server >= 1.37.1); older servers ignore the field.
  parentConversationId?: string;
  workingDir?: string;
  worktree?: boolean;
  encryptedAgentSettings?: Record<string, SettingsValue>;
  encryptedConversationSettings?: Record<string, SettingsValue>;
  secretsEncrypted?: boolean;
  customSecrets?: CustomSecretInput[];
  // When set, the conversation launches from this AgentProfile (resolved
  // server-side) instead of an inline ``agent_settings`` dump (#3727).
  agentProfileId?: string;
  agentProfileKind?: AgentKind;
  /** LLM profile the agent profile runs with instead of its own. */
  llmProfileOverride?: string;
  titleLlmProfile?: string;
  runtimeServicesInfo?: RuntimeServicesInfo | null;
  executionRuntime?: AgentServerInfo["execution_runtime"];
  workspaceHookConfig?: HookConfig | null;
  /**
   * Whether a Model Router meta-profile is currently active. The
   * route-at-conversation-start system-message suffix is only emitted when
   * this is true AND ``settings.run_router_at_conversation_start`` is on —
   * without an active meta-profile the agent-server does not attach the
   * ``route_task_to_model`` tool, so the instruction would be a no-op (or
   * worse, tell the agent to call a tool it lacks). Defaults to false so a
   * sync caller that omits it never emits the suffix.
   */
  hasActiveMetaProfile?: boolean;
}

/**
 * Build the `request.secrets` map shared by the standard and planning
 * conversation builders. Every saved secret rides as a LookupSecret the
 * agent-server resolves from its own store at spawn time — `request.secrets` is
 * the sole channel, uniform for ACP and non-ACP (agent-canvas#1039). For ACP the
 * resolution runs off the event loop (software-agent-sdk#3510, >=1.25.0), so the
 * loopback fetch can't deadlock. Returns `undefined` when there are no custom
 * secrets so callers can omit the field.
 */
export function buildCustomSecrets(
  customSecrets: CustomSecretInput[] | undefined,
): Record<string, LookupSecret> | undefined {
  if (!customSecrets?.length) return undefined;

  const backend = getEffectiveLocalBackend();
  const headers = backend ? buildAuthHeaders(backend) : {};

  const secrets: Record<string, LookupSecret> = {};
  for (const secret of customSecrets) {
    const lookupSecret: LookupSecret = {
      kind: "LookupSecret",
      url: `/api/settings/secrets/${encodeURIComponent(secret.name)}`,
      description: secret.description,
    };
    if (Object.keys(headers).length > 0) {
      lookupSecret.headers = headers;
    }
    secrets[secret.name] = lookupSecret;
  }
  return secrets;
}

export function buildStartConversationRequest(
  options: StartConversationOptions,
): AgentSettingsStartConversationPayload {
  const sourceAgentSettings = options.encryptedAgentSettings
    ? { ...options.settings, agent_settings: options.encryptedAgentSettings }
    : options.settings;

  const acpMode = isAcpAgent(sourceAgentSettings);
  const launchAgentKind = options.agentProfileId
    ? options.agentProfileKind
    : acpMode
      ? "acp"
      : "openhands";
  // The profile path rebuilds the agent server-side; building the inline
  // settings here would clone the whole bundled skill catalog only to discard
  // the result.
  const agentSettings = options.agentProfileId
    ? null
    : buildConfiguredAgentSettings(
        sourceAgentSettings,
        options.runtimeServicesInfo,
        options.query,
        options.hasActiveMetaProfile,
      );
  const savedSuffix = toRecord(
    toRecord(sourceAgentSettings.agent_settings).agent_context,
  ).system_message_suffix;
  // Router-at-start stays inline-only because profile-resolved agents do not
  // have the route_task_to_model tool.
  const profileLaunchSuffix = [
    typeof savedSuffix === "string" ? savedSuffix : undefined,
    buildRuntimeServicesSystemSuffix(options.runtimeServicesInfo),
    buildGitIdentitySystemSuffix(options.settings),
  ]
    .filter((suffix): suffix is string => Boolean(suffix))
    .join("\n\n");
  const launchAdditions = {
    ...(profileLaunchSuffix
      ? { system_message_suffix_append: profileLaunchSuffix }
      : {}),
    ...(options.llmProfileOverride
      ? { llm_profile_ref: options.llmProfileOverride }
      : {}),
  };
  const acpServerTag = acpMode
    ? getAcpServerTag(sourceAgentSettings)
    : undefined;

  const sourceConversationOptions = options.encryptedConversationSettings
    ? {
        ...options,
        settings: {
          ...options.settings,
          conversation_settings: options.encryptedConversationSettings,
        },
      }
    : options;

  const conversationSettings = buildConfiguredConversationSettings({
    ...sourceConversationOptions,
    executionRuntime: options.executionRuntime,
  });

  const payload: AgentSettingsStartConversationPayload = {
    // ``agent_profile_id`` and ``agent_settings`` are mutually exclusive agent
    // sources; the profile path lets the server resolve the profile (#3727).
    //
    // Enrichment boundary: on the profile path the server rebuilds the agent
    // purely from the stored profile fields, so the client-owned enrichments
    // this adapter folds into ``agent_settings`` do NOT apply. The exec toolset
    // (terminal/file_editor/task_tracker) and public-skill loading are the
    // server/SDK's responsibility to restore on the profile path — tracked in
    // software-agent-sdk#3967 (profile resolution must attach the default
    // toolset + public skills, else a profile-launched OpenHands agent has only
    // Finish/Think). The Canvas UI tool is a top-level client tool and
    // therefore works on both inline-agent and profile launch paths.
    //
    // The saved global suffix and ``RUNTIME_SERVICES`` are not part of the
    // stored profile, so the profile path sends them as
    // ``agent_launch_additions``.
    //
    // Persistent memory is NOT on that boundary: ``load_memory`` is a global
    // user preference, so the agent-server stamps the stored
    // ``agent_settings.agent_context.load_memory`` onto the profile-resolved
    // agent the same way it already applies the global ``mcp_config``. The
    // toggle therefore applies to both launch paths, and the client must not
    // re-send it here (``agent_profile_id`` and ``agent_settings`` are
    // mutually exclusive).
    ...(options.agentProfileId
      ? {
          agent_profile_id: options.agentProfileId,
          ...(Object.keys(launchAdditions).length > 0
            ? { agent_launch_additions: launchAdditions }
            : {}),
        }
      : { agent_settings: agentSettings as AgentSettingsPayload }),
    workspace: conversationSettings.workspace,
    // The agent-server caches each client tool's schema per tool *name* for the
    // life of the process and rejects a re-registration with a different schema
    // (`ClientToolSchemaConflictError`). Editing either schema below therefore
    // requires restarting a long-running dev agent-server before new
    // conversations can start.
    client_tools:
      launchAgentKind === "openhands"
        ? [
            CANVAS_UI_CLIENT_TOOL,
            LAUNCH_CHILD_CONVERSATION_CLIENT_TOOL,
            REQUEST_SECRET_CLIENT_TOOL,
            CODE_CRITIQUE_CLIENT_TOOL,
            CONNECT_DISCORD_CLIENT_TOOL,
            ...(options.automationSetup
              ? [AUTOMATION_FORM_UPDATE_CLIENT_TOOL]
              : []),
          ]
        : [],
    confirmation_policy:
      getConversationConfirmationPolicy(conversationSettings),
    max_iterations: resolveMaxIterations(conversationSettings.max_iterations),
    stuck_detection: true,
    autotitle: true,
    ...(options.titleLlmProfile
      ? { title_llm_profile: options.titleLlmProfile }
      : {}),
    worktree:
      options.executionRuntime === "docker"
        ? false
        : (options.worktree ?? true),
  };

  // Stamp the client source tag so the agent-server can attribute the
  // conversation to Canvas in telemetry (conversation_source = "canvas").
  // A profile launch resolves the ACP server server-side, so don't stamp the
  // tag from current settings (it may not match the launched profile).
  const baseTags = options.automationSetup
    ? buildAutomationSetupModeTags(options.automationSetupTags)
    : {};
  if (!options.agentProfileId && acpServerTag) {
    payload.tags = {
      ...baseTags,
      [ACP_SERVER_TAG_KEY]: acpServerTag,
      [CLIENT_SOURCE_TAG_KEY]: AGENT_CANVAS_SOURCE,
    };
  } else {
    payload.tags = {
      ...baseTags,
      [CLIENT_SOURCE_TAG_KEY]: AGENT_CANVAS_SOURCE,
    };
  }

  // ``secrets_encrypted`` makes the agent-server decrypt request secrets at
  // conversation start. Non-ACP conversations need it for encrypted LLM keys.
  // ACP normally carries provider credentials as LookupSecrets, so avoid
  // forcing a cipher on fresh ACP-only backends. The exception is MCP:
  // encrypted settings round-trip mcp_config secrets as Fernet tokens,
  // and ACP forwards mcp_config directly to the subprocess.
  if (
    !options.agentProfileId &&
    options.secretsEncrypted &&
    (!acpMode || hasEncryptedMcpSecrets(agentSettings?.mcp_config))
  ) {
    payload.secrets_encrypted = true;
  }

  if (options.conversationId) {
    payload.conversation_id = options.conversationId;
  }

  if (options.parentConversationId) {
    payload.parent_conversation_id = options.parentConversationId;
  }

  const securityAnalyzer =
    getConversationSecurityAnalyzer(conversationSettings);
  if (securityAnalyzer) {
    payload.security_analyzer = securityAnalyzer;
  }

  if (conversationSettings.initial_message) {
    payload.initial_message = conversationSettings.initial_message;
  }

  if (conversationSettings.plugins) {
    payload.plugins = conversationSettings.plugins;
  }

  if (conversationSettings.hook_config) {
    payload.hook_config = conversationSettings.hook_config;
  } else if (options.workspaceHookConfig) {
    payload.hook_config = options.workspaceHookConfig;
  }

  const toolModuleQualnames = {
    ...((conversationSettings.tool_module_qualnames as
      | Record<string, string>
      | undefined) ?? {}),
  };
  delete toolModuleQualnames[LEGACY_CANVAS_UI_TOOL_NAME];
  delete toolModuleQualnames[CANVAS_UI_CLIENT_TOOL_NAME];
  delete toolModuleQualnames[LAUNCH_CHILD_CONVERSATION_TOOL_NAME];
  if (Object.keys(toolModuleQualnames).length > 0) {
    payload.tool_module_qualnames = toolModuleQualnames;
  }

  if (conversationSettings.agent_definitions) {
    payload.agent_definitions = conversationSettings.agent_definitions;
  }

  const secrets = buildCustomSecrets(options.customSecrets);
  if (secrets) {
    payload.secrets = secrets;
  }

  return payload;
}

export function buildStartPlanningConversationRequest(options: {
  encryptedAgentSettings: Record<string, SettingsValue>;
  workingDir: string;
  parentConversationId: string;
  initialMessage?: string;
  secretsEncrypted?: boolean;
  customSecrets?: CustomSecretInput[];
  /** Mirrors the parent's configured `conversation_settings.max_iterations` — see DEFAULT_MAX_ITERATIONS. */
  maxIterations?: number;
  /** Mirrors the code agent's skill filtering — see buildConfiguredOpenHandsAgentSettings. */
  skillEnablement?: SkillEnablement;
  /** Mirrors the main conversation's workspace selection — see buildConfiguredConversationSettings. */
  executionRuntime?: AgentServerInfo["execution_runtime"];
}): RawAgentStartConversationPayload {
  const agentSettings = toRecord(options.encryptedAgentSettings);
  const llm = buildNormalizedLlmSettings(agentSettings.llm);
  // Stream assistant tokens, matching the code agent (see
  // buildConfiguredOpenHandsAgentSettings) — otherwise the agent-server never
  // emits StreamingDeltaEvents for the planner and its replies would appear
  // all at once instead of token-by-token.
  llm.stream = true;

  const planPath = buildPlanPath(options.workingDir);

  // Put the planner's directive + boundaries in the system prompt (matching the
  // OpenHands app-server's PLANNING_AGENT_INSTRUCTION), preserving any suffix
  // buildAgentContext already set (e.g. the runtime-services block).
  const agentContext = buildAgentContext(
    agentSettings,
    undefined,
    options.skillEnablement,
  );
  const existingSuffix = agentContext.system_message_suffix;
  agentContext.system_message_suffix =
    typeof existingSuffix === "string"
      ? `${PLANNING_AGENT_INSTRUCTION}\n\n${existingSuffix}`
      : PLANNING_AGENT_INSTRUCTION;

  // Idle planner: "Create a Plan" only switches to plan mode and provisions
  // this conversation; the user sends the first message themselves, so nothing
  // is injected into the chat. An explicit initialMessage is still honored.
  const initialMessage = buildInitialMessage(options.initialMessage);

  const payload: RawAgentStartConversationPayload = {
    agent: {
      kind: "Agent",
      llm,
      tools: [
        { name: "glob", params: {} },
        { name: "grep", params: {} },
        {
          name: PLANNING_FILE_EDITOR_TOOL_NAME,
          params: { plan_path: planPath },
        },
      ],
      system_prompt_filename: PLANNING_SYSTEM_PROMPT_FILENAME,
      system_prompt_kwargs: { plan_structure: PLAN_STRUCTURE_TEXT },
      // agent_context (skills + project context) is intentionally included so
      // the planner shares the code agent's project context. This goes beyond
      // the bare SDK `get_planning_agent()` preset (which sets no context); it
      // mirrors how the frontend builds every agent, so the local planner is
      // not context-starved relative to the code agent.
      agent_context: agentContext,
      // Mirror the SDK planning preset's condenser (openhands-tools preset
      // `get_planning_condenser`): a larger rolling window and more pinned
      // initial context than the default, with its own usage_id so its
      // summarization LLM calls are attributed separately. The planning
      // conversation is sent as a raw agent spec (it bypasses the agent-server's
      // default agent assembly), so without this it would never condense —
      // diverging from the canonical planning agent on long sessions.
      condenser: {
        kind: "LLMSummarizingCondenser",
        llm: { ...llm, usage_id: "planning_condenser" },
        max_size: 100,
        keep_first: 6,
      },
    },
    workspace:
      options.executionRuntime === "docker"
        ? {
            kind: "DockerExecutionWorkspace",
            working_dir: DOCKER_EXECUTION_WORKING_DIR,
          }
        : {
            kind: "LocalWorkspace",
            working_dir: options.workingDir,
          },
    // No Canvas UI client tool: the planner's only output is PLAN.md, which the
    // Planner tab surfaces on its own via PlanningFileEditorObservation. Handing
    // it the panel-control tool would only let it navigate the right-side panel
    // away from the plan the user is reading.
    client_tools: [],
    confirmation_policy: { kind: "NeverConfirm" },
    max_iterations: options.maxIterations ?? DEFAULT_MAX_ITERATIONS,
    stuck_detection: true,
    autotitle: false,
    worktree: false,
    // Two independent links to the parent, for two different jobs:
    //
    // - ``parent_conversation_id`` is the server-owned relationship (SDK
    //   #4188, agent-server >= 1.37.1). The parent's ``sub_conversation_ids``
    //   is derived from it, so the planner is recoverable from the server on
    //   any browser and after storage loss. Older agent-servers ignore the
    //   field (``StartConversationRequest`` does not forbid extras), which is
    //   why the client-side metadata hint is still written as a fallback.
    // - The tag is what hides the helper from the conversation list; it is
    //   also the only marker on agent-servers too old for the parent link.
    parent_conversation_id: options.parentConversationId,
    tags: { [LOCAL_PLANNER_PARENT_TAG_KEY]: options.parentConversationId },
    ...(initialMessage ? { initial_message: initialMessage } : {}),
  };

  if (options.secretsEncrypted) {
    payload.secrets_encrypted = true;
  }

  const secrets = buildCustomSecrets(options.customSecrets);
  if (secrets) {
    payload.secrets = secrets;
  }

  return payload;
}

/**
 * Resolve the encrypted LLM config for a named LLM profile, so a planner can
 * run the parent conversation's *current* model (`active_profile`, tracking
 * `/model` and `SwitchLLMTool`) rather than a stale launch-time value.
 * Returns `null` — caller falls back further — if unknown or lookup fails.
 */
async function resolveLlmProfileSettings(
  profileName: string,
): Promise<SettingsRecord | null> {
  try {
    const { default: ProfilesService } =
      await import("./profiles-service/profiles-service.api");
    // ``encrypted`` matches ``secrets_encrypted`` on the payload: the
    // agent-server decrypts with the same cipher it encrypted with.
    const detail = await ProfilesService.getProfile(profileName, "encrypted");
    return isPlainRecord(detail.config) ? detail.config : null;
  } catch (error) {
    console.warn(
      `Falling back: could not resolve LLM profile ${profileName}`,
      error,
    );
    return null;
  }
}

/**
 * Resolve the encrypted LLM config the given AgentProfile launches with, as a
 * fallback for `resolveLlmProfileSettings`. AgentProfiles hold a reference
 * (`llm_profile_ref`), not credentials, so this is a two-hop lookup: profile
 * id -> llm profile name -> encrypted LLM config. Returns `null` — caller
 * falls back to global settings — for an unknown/ACP/dangling-ref profile or
 * a failed lookup, none of which should block plan creation outright.
 */
async function resolveAgentProfileLlmSettings(
  agentProfileId: string,
): Promise<SettingsRecord | null> {
  try {
    const { default: AgentProfilesService } =
      await import("./agent-profiles-service/agent-profiles-service.api");

    const { profiles } = await AgentProfilesService.listProfiles();
    const summary = profiles.find(
      (profile) => profile.id === agentProfileId && profile.llm_profile_ref,
    );
    if (!summary?.llm_profile_ref) return null;

    return await resolveLlmProfileSettings(summary.llm_profile_ref);
  } catch (error) {
    console.warn(
      `Falling back to global agent settings: could not resolve the LLM for agent profile ${agentProfileId}`,
      error,
    );
    return null;
  }
}

export async function buildStartPlanningConversationRequestWithEncryptedSettings(options: {
  workingDir: string;
  parentConversationId: string;
  /**
   * The parent conversation's current LLM profile (`AppConversation.active_profile`,
   * tracking `/model` and `SwitchLLMTool`). Takes priority over
   * `parentAgentProfileId` so a model switch on the parent carries over to a
   * planner created afterward, without a *different* conversation's global
   * profile activation repointing it.
   */
  parentActiveProfileName?: string | null;
  /**
   * `launched_agent_profile.agent_profile_id` of the parent, when started
   * from an AgentProfile. Fallback for when `parentActiveProfileName` can't
   * be resolved (e.g. an ACP parent, whose `active_profile` is a stale
   * launch-time snapshot rather than anything the ACP agent itself runs).
   */
  parentAgentProfileId?: string | null;
  initialMessage?: string;
  /** The server's `execution_runtime` — threads through to workspace selection. */
  executionRuntime?: AgentServerInfo["execution_runtime"];
}): Promise<RawAgentStartConversationPayload> {
  const { SecretsService } = await import("./secrets-service");

  const [settingsResult, customSecrets] = await Promise.all([
    SettingsService.getSettingsForConversation(),
    SecretsService.getSecrets(),
  ]);

  const profileLlm =
    (options.parentActiveProfileName
      ? await resolveLlmProfileSettings(options.parentActiveProfileName)
      : null) ??
    (options.parentAgentProfileId
      ? await resolveAgentProfileLlmSettings(options.parentAgentProfileId)
      : null);
  const encryptedAgentSettings: Record<string, SettingsValue> = profileLlm
    ? { ...settingsResult.agentSettings, llm: profileLlm as SettingsValue }
    : settingsResult.agentSettings;

  await assertSubscriptionAuthReady(encryptedAgentSettings);

  // Mirror the code agent's configured cap (see DEFAULT_MAX_ITERATIONS) rather
  // than hardcoding a different value the planner could silently stop against.
  const maxIterations = resolveMaxIterations(
    settingsResult.conversationSettings.max_iterations,
  );

  return buildStartPlanningConversationRequest({
    ...options,
    encryptedAgentSettings,
    secretsEncrypted: settingsResult.secretsEncrypted,
    customSecrets,
    maxIterations,
    skillEnablement: settingsResult.skillEnablement,
  });
}

export const SUBSCRIPTION_LOGIN_REQUIRED_ERROR =
  "Connect your ChatGPT subscription before starting a conversation with this LLM profile.";

/**
 * Throws if a ChatGPT subscription LLM profile is not connected.
 * Called before conversation creation and LLM profile switch only — not on
 * subsequent message sends or conversation resume. The agent-server must handle
 * mid-conversation token expiry gracefully.
 */
export async function assertSubscriptionAuthReady(
  agentSettings: Record<string, unknown>,
): Promise<void> {
  const llm = toRecord(agentSettings.llm);
  if (!isSubscriptionLlmConfig(llm)) return;

  const status = await LLMSubscriptionService.getOpenAIStatus();
  if (!status.connected) {
    throw new Error(SUBSCRIPTION_LOGIN_REQUIRED_ERROR);
  }
}

export async function buildStartConversationRequestWithEncryptedSettings(options: {
  settings: Settings;
  query?: string;
  automationSetup?: boolean;
  automationSetupTags?: Record<string, string>;
  conversationInstructions?: string;
  plugins?: PluginSpec[];
  conversationId?: string;
  parentConversationId?: string;
  workingDir?: string;
  /** Workspace root for the hooks lookup, not the per-conversation `workingDir` (#16907). */
  hooksProjectDir?: string | null;
  worktree?: boolean;
  agentProfileId?: string;
  agentProfileKind?: AgentKind;
  llmProfileOverride?: string;
  titleLlmProfile?: string;
  /** Already-fetched encrypted settings, to avoid a duplicate round-trip. */
  resolvedConversationSettings?: Awaited<
    ReturnType<typeof SettingsService.getSettingsForConversation>
  >;
}): Promise<Record<string, unknown>> {
  const [
    settingsResult,
    customSecrets,
    serverInfo,
    workspaceHookConfig,
    metaProfiles,
  ] = await Promise.all([
    options.resolvedConversationSettings
      ? Promise.resolve(options.resolvedConversationSettings)
      : SettingsService.getSettingsForConversation(),
    SecretsService.getSecrets(),
    fetchBackendServerInfo(),
    options.hooksProjectDir === null
      ? Promise.resolve(null)
      : HooksService.loadWorkspaceHooks(options.hooksProjectDir),
    // Best-effort: if the meta-profiles endpoint is unreachable we cannot
    // confirm a router is active, so fail closed (no route-at-start suffix).
    MetaProfilesService.listMetaProfiles().catch(() => null),
  ]);

  const { agentSettings, conversationSettings, secretsEncrypted } =
    settingsResult;
  const runtimeServicesInfo = parseRuntimeServicesInfo(
    (serverInfo as { runtime_services?: unknown } | null)?.runtime_services,
  );
  const executionRuntime = serverInfo?.execution_runtime;
  const hasActiveMetaProfile = !!metaProfiles?.active_meta_profile;

  // A profile launch resolves the LLM server-side, so the current-settings
  // subscription check doesn't apply (and can't see the profile's LLM).
  if (!options.agentProfileId) {
    await assertSubscriptionAuthReady(agentSettings);
  }

  return buildStartConversationRequest({
    ...options,
    encryptedAgentSettings: agentSettings,
    encryptedConversationSettings: conversationSettings,
    secretsEncrypted,
    customSecrets,
    runtimeServicesInfo,
    executionRuntime,
    workspaceHookConfig,
    hasActiveMetaProfile,
  });
}
