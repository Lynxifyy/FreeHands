/**
 * Turns the app's settings into the agent-settings and conversation-settings
 * payloads the agent server expects: agent kind, tools, client tools, skills,
 * plan mode, git identity and the runtime-services system suffix.
 */

import {
  buildRouterAtStartSystemSuffix,
  buildRuntimeServicesSystemSuffix,
  type RuntimeServicesInfo,
} from "./runtime-services";
import { ACP_SETTINGS_KEYS } from "@openhands/typescript-client";
import { SKILLS_CATALOG } from "@openhands/extensions/skills";
import { DEFAULT_SETTINGS } from "#/services/settings";
import { Settings } from "#/types/settings";
import {
  getAcpPreferredDefaultModel,
  getAcpProvider,
  resolveEffectiveAcpModel,
} from "#/constants/acp-providers";
import { getAgentServerWorkingDir } from "./agent-server-config";

import { PluginSpec } from "./conversation-service/agent-server-conversation-service.types";
import {
  buildSkillEnablementFilter,
  findInvokedCatalogSkill,
  toSkillEnablement,
} from "#/utils/skill-enablement";
import {
  LLM_AUTH_TYPE_SUBSCRIPTION,
  OPENAI_SUBSCRIPTION_VENDOR,
  isSubscriptionLlmConfig,
} from "#/constants/llm-subscription";
import type { AgentServerInfo } from "./agent-server-compatibility";
import type { SkillEnablement } from "#/utils/skill-enablement";

// Falls back to the same default the code agent uses when the user has not
// configured `conversation_settings.max_iterations` (see buildConfiguredConversationSettings).
export const DEFAULT_MAX_ITERATIONS = 500;

export function resolveMaxIterations(value: unknown): number {
  return typeof value === "number" ? value : DEFAULT_MAX_ITERATIONS;
}
export type SettingsRecord = Record<string, unknown>;

interface AgentToolSpec {
  name: string;
  params: SettingsRecord;
}

export type AgentSettingsPayload = SettingsRecord & {
  llm?: SettingsRecord;
  agent_context: SettingsRecord;
  tools?: AgentToolSpec[];
};

interface LocalWorkspacePayload {
  kind: "LocalWorkspace";
  working_dir: string;
}

export const DOCKER_EXECUTION_WORKING_DIR = "/workspace" as const;

interface DockerExecutionWorkspacePayload {
  kind: "DockerExecutionWorkspace";
  working_dir: typeof DOCKER_EXECUTION_WORKING_DIR;
}

export type WorkspacePayload =
  | LocalWorkspacePayload
  | DockerExecutionWorkspacePayload;

export interface InitialMessagePayload {
  role: "user";
  content: Array<{ type: "text"; text: string }>;
  run: true;
}

type ConversationSettingsPayload = SettingsRecord & {
  workspace: WorkspacePayload;
  initial_message?: InitialMessagePayload;
};

const FERNET_TOKEN_PREFIX = "gAAAAA";

const CONVERSATION_SETTINGS_METADATA_KEYS = new Set([
  "schema_version",
  "agent_settings",
  "workspace",
  "conversation_id",
  "initial_message",
  "plugins",
]);

export function toRecord(value: unknown): SettingsRecord {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }

  return structuredClone(value as SettingsRecord);
}

function normalizeSecretString(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function buildNormalizedLlmSettings(value: unknown): SettingsRecord {
  const llm = toRecord(value);

  llm.model =
    typeof llm.model === "string" && llm.model.trim().length > 0
      ? llm.model
      : DEFAULT_SETTINGS.llm_model;

  const apiKey = normalizeSecretString(llm.api_key);
  if (apiKey) {
    llm.api_key = apiKey;
  } else {
    delete llm.api_key;
  }

  const baseUrl = normalizeSecretString(llm.base_url);
  if (baseUrl) {
    llm.base_url = baseUrl;
  } else {
    delete llm.base_url;
  }

  if (isSubscriptionLlmConfig(llm)) {
    llm.auth_type = LLM_AUTH_TYPE_SUBSCRIPTION;
    llm.subscription_vendor = OPENAI_SUBSCRIPTION_VENDOR;
    delete llm.api_key;
  } else {
    delete llm.auth_type;
    delete llm.subscription_vendor;
  }

  return llm;
}

export function isPlainRecord(
  value: unknown,
): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function hasEncryptedString(value: unknown): boolean {
  if (typeof value === "string") {
    return value.startsWith(FERNET_TOKEN_PREFIX);
  }
  if (Array.isArray(value)) {
    return value.some(hasEncryptedString);
  }
  if (isPlainRecord(value)) {
    return Object.values(value).some(hasEncryptedString);
  }
  return false;
}

export function hasEncryptedMcpSecrets(mcpConfig: unknown): boolean {
  if (!isPlainRecord(mcpConfig)) {
    return false;
  }

  return Object.values(mcpConfig).some(hasEncryptedString);
}

export function getConversationConfirmationPolicy(
  conversationSettings: SettingsRecord,
) {
  if (conversationSettings.confirmation_mode !== true) {
    return { kind: "NeverConfirm" };
  }

  if (conversationSettings.security_analyzer === "llm") {
    return { kind: "ConfirmRisky", threshold: "HIGH", confirm_unknown: true };
  }

  return { kind: "AlwaysConfirm" };
}

export function getConversationSecurityAnalyzer(
  conversationSettings: SettingsRecord,
) {
  switch (conversationSettings.security_analyzer) {
    case "llm":
      return { kind: "LLMSecurityAnalyzer" };
    case "pattern":
      return { kind: "PatternSecurityAnalyzer" };
    case "policy_rail":
      return { kind: "PolicyRailSecurityAnalyzer" };
    default:
      return undefined;
  }
}

function isToolRecord(
  value: unknown,
): value is { name: string; params?: unknown } {
  return (
    !!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    typeof (value as { name?: unknown }).name === "string"
  );
}

/** Unset `tools` is left to the server; a list is sent as given. */
function getAgentTools(
  agentSettings: SettingsRecord,
): AgentToolSpec[] | undefined {
  const configuredTools = agentSettings.tools;
  if (
    !Array.isArray(configuredTools) ||
    !configuredTools.every((tool) => isToolRecord(tool))
  ) {
    return undefined;
  }
  return configuredTools.map((tool) => ({
    name: tool.name,
    params: toRecord(tool.params),
  }));
}

export function buildInitialMessage(
  query?: string,
  conversationInstructions?: string,
): InitialMessagePayload | null {
  const parts = [query?.trim(), conversationInstructions?.trim()].filter(
    Boolean,
  );
  if (parts.length === 0) {
    return null;
  }

  return {
    role: "user",
    content: [{ type: "text", text: parts.join("\n\n") }],
    run: true,
  };
}

/**
 * Shape of a bundled skill entry passed to the agent-server SDK via
 * `agent_context.skills`. Mirrors the SDK's `Skill` model fields that
 * the server uses for trigger matching, activation, and system-prompt
 * injection.
 */
interface BundledSkill {
  name: string;
  content: string;
  trigger: { type: "keyword"; keywords: string[] } | null;
  source: string;
  description: string | null;
  is_agentskills_format: true;
  license?: string;
  compatibility?: string;
}

/**
 * Convert the bundled `SKILLS_CATALOG` entries into the SDK `Skill` JSON
 * shape so the agent-server can perform trigger matching, skill activation,
 * and system-prompt injection without cloning the extensions repo.
 *
 * The SDK discriminates triggers via `{ type: "keyword", keywords: [...] }`.
 * Skills with no triggers get `trigger: null` (always-active / on-demand).
 */
let bundledSkillsCache: BundledSkill[] | null = null;

function buildBundledSkills(): BundledSkill[] {
  if (bundledSkillsCache) return bundledSkillsCache;
  bundledSkillsCache = SKILLS_CATALOG.map((entry) => {
    const trigger: BundledSkill["trigger"] =
      entry.triggers?.length > 0
        ? { type: "keyword", keywords: entry.triggers }
        : null;

    // Use the absolute path to the skill's SKILL.md so the Python
    // agent-server can resolve bundled resources (scripts/, references/).
    // Falls back to "public" in library builds where the path isn't known.
    const skillsDir =
      (typeof window === "undefined"
        ? ""
        : (window as { __EXTENSIONS_SKILLS_DIR__?: string })
            .__EXTENSIONS_SKILLS_DIR__) || __EXTENSIONS_SKILLS_DIR__;
    // Forward slashes keep the wire path stable across platforms; both Node
    // and Python accept them on Windows.
    const source = skillsDir
      ? `${skillsDir.replace(/\\/g, "/")}/${entry.name}/SKILL.md`
      : "public";

    return {
      name: entry.name,
      content: entry.content,
      trigger,
      source,
      description: entry.description ?? null,
      is_agentskills_format: true as const,
      ...(entry.license ? { license: entry.license } : {}),
      ...(entry.compatibility ? { compatibility: entry.compatibility } : {}),
    };
  });
  return bundledSkillsCache;
}

/**
 * Git identity is a top-level app setting, but the agent only ever sees the
 * system prompt and the repository. Tell it explicitly which identity to
 * commit with so it never falls back to a tool default.
 */
export function buildGitIdentitySystemSuffix(
  settings: Settings,
): string | undefined {
  const name = settings.git_user_name?.trim();
  const email = settings.git_user_email?.trim();
  if (!name && !email) return undefined;

  const identity = [name, email ? `<${email}>` : undefined]
    .filter(Boolean)
    .join(" ");
  return [
    "<GIT_IDENTITY>",
    `Commit as ${identity}.`,
    "Before running git, export GIT_AUTHOR_NAME, GIT_AUTHOR_EMAIL, GIT_COMMITTER_NAME and GIT_COMMITTER_EMAIL to that identity.",
    "Never add a Co-authored-by trailer unless the user explicitly asks for one.",
    "</GIT_IDENTITY>",
  ].join("\n");
}

export function buildAgentContext(
  agentSettings: SettingsRecord,
  runtimeServicesInfo?: RuntimeServicesInfo | null,
  enablement: SkillEnablement = {},
  invokedCatalogSkill?: string,
  runRouterAtStart?: boolean,
  hasActiveRouter?: boolean,
  gitIdentitySuffix?: string,
): SettingsRecord {
  const runtimeServicesSuffix =
    buildRuntimeServicesSystemSuffix(runtimeServicesInfo);
  const routerAtStartSuffix = buildRouterAtStartSystemSuffix(
    runRouterAtStart ?? false,
    hasActiveRouter ?? false,
  );
  const existingContext = toRecord(agentSettings.agent_context);

  // Merge bundled public skills with any skills already present in the
  // agent context (e.g. user-defined skills set via the settings API).
  const existingSkills = Array.isArray(existingContext.skills)
    ? (existingContext.skills as SettingsRecord[])
    : [];
  const disabledSkills = enablement.disabledSkills ?? [];
  const disabledSkillNames = new Set(disabledSkills);
  const isSkillEnabled = buildSkillEnablementFilter(enablement);

  // The bundled catalog is allow-listed, not deny-listed: it is a build-time
  // snapshot of ~60 skills, so a deny-list puts every future addition into
  // every system prompt (OpenHands#16302). Skills the agent context already
  // carries are user-authored and stay opt-out. A skill the opening message
  // invokes by name overrides both, for this conversation only.
  const mergedSkills = [
    ...existingSkills.filter(
      (skill) =>
        typeof skill.name !== "string" || !disabledSkillNames.has(skill.name),
    ),
    ...buildBundledSkills().filter(
      (skill) =>
        skill.name === invokedCatalogSkill || isSkillEnabled(skill.name),
    ),
  ];

  return {
    ...existingContext,
    // Public skills are bundled at build time from the @openhands/extensions
    // npm package and passed directly in agent_context.skills. Setting
    // load_public_skills to false tells the agent-server SDK to skip its own
    // extensions-repo clone — the frontend is the sole source of public
    // skills now.
    //
    // Migration: the former VITE_LOAD_PUBLIC_SKILLS env var was removed
    // because bundled skills have no clone latency. Users who previously set
    // VITE_LOAD_PUBLIC_SKILLS=false to avoid clone delays no longer need it.
    skills: mergedSkills,
    load_public_skills: false,
    load_user_skills: true,
    load_project_skills: true,
    // The backend also auto-loads user/project skills; the deny-list must
    // travel with the context so those skills are excluded from the system
    // prompt too. The allow-list has no counterpart to send: the backend
    // loads no catalog skills of its own (`load_public_skills` is false).
    disabled_skills: disabledSkills,
    ...(runtimeServicesSuffix || routerAtStartSuffix || gitIdentitySuffix
      ? {
          system_message_suffix: [
            typeof existingContext.system_message_suffix === "string"
              ? existingContext.system_message_suffix
              : undefined,
            runtimeServicesSuffix,
            routerAtStartSuffix,
            gitIdentitySuffix,
          ]
            .filter((s): s is string => Boolean(s))
            .join("\n\n"),
        }
      : {}),
  };
}

export function isAcpAgent(settings: Settings): boolean {
  const agentSettings = toRecord(settings.agent_settings);
  return agentSettings.agent_kind === "acp";
}

export function getAcpServerTag(settings: Settings): string | undefined {
  const agentSettings = toRecord(settings.agent_settings);
  const value = agentSettings.acp_server;
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function resolveAcpCommand(agentSettings: SettingsRecord): unknown {
  const cmd = agentSettings.acp_command;
  const isEmpty = Array.isArray(cmd) && cmd.length === 0;
  const noCommand = cmd === undefined;
  if (!isEmpty && !noCommand) {
    return cmd;
  }

  const serverKey =
    typeof agentSettings.acp_server === "string"
      ? agentSettings.acp_server
      : undefined;
  const provider = getAcpProvider(serverKey);
  return provider ? [...provider.default_command] : cmd;
}

function buildConfiguredAcpAgentSettings(
  settings: Settings,
  runtimeServicesInfo?: RuntimeServicesInfo | null,
  query?: string,
  hasActiveMetaProfile?: boolean,
): AgentSettingsPayload {
  const agentSettings = toRecord(settings.agent_settings);
  const payload: AgentSettingsPayload = {
    agent_kind: "acp",
    agent_context: buildAgentContext(
      agentSettings,
      runtimeServicesInfo,
      toSkillEnablement(settings),
      findInvokedCatalogSkill(query),
      settings.run_router_at_conversation_start,
      hasActiveMetaProfile,
      buildGitIdentitySystemSuffix(settings),
    ),
  };

  // TODO(#1019): set ``acp_isolate_data_dir: true`` here for a containerized
  // backend so concurrent same-provider conversations don't race on a shared
  // HOME. The SDK supports it (software-agent-sdk#3492), but the released
  // ``@openhands/typescript-client`` (1.24.3) doesn't surface it on
  // ``ACPAgentSettings`` yet, so sending it risks a validation error on older
  // servers. Cloud grouping isolation is separate (agent-canvas#1016).

  for (const key of ACP_SETTINGS_KEYS) {
    // ``acp_model`` is resolved separately below so a saved ``null`` still
    // falls back to the provider's default rather than being dropped.
    if (key === "acp_model") continue;
    // ``acp_env`` is deprecated — provider creds now route via ``request.secrets``.
    if (key === "acp_env") continue;
    const value =
      key === "acp_command"
        ? resolveAcpCommand(agentSettings)
        : agentSettings[key];
    if (value !== undefined && value !== null) {
      payload[key] = value;
    }
  }

  // ``mcp_config`` is a shared field (not in ACP_SETTINGS_KEYS): forward it
  // so the ACP subprocess connects to the configured MCP servers at session
  // creation. Only include it when it actually carries servers — an empty or
  // malformed value is dropped rather than sending ``mcp_config: {}``.
  const mcpConfig = toRecord(agentSettings.mcp_config);
  if (Object.keys(mcpConfig).length > 0) {
    payload.mcp_config = mcpConfig;
  }

  // A saved ``acp_model: null`` leaves the agent on its own default, unless
  // Canvas prefers another (see getAcpPreferredDefaultModel).
  const serverKey =
    typeof agentSettings.acp_server === "string"
      ? agentSettings.acp_server
      : undefined;
  const effectiveModel = resolveEffectiveAcpModel({
    configured: agentSettings.acp_model as string | null | undefined,
    providerDefault: getAcpPreferredDefaultModel(serverKey),
  });
  if (effectiveModel) {
    payload.acp_model = effectiveModel;
  }

  return payload;
}

export function buildConfiguredOpenHandsAgentSettings(
  settings: Settings,
  runtimeServicesInfo?: RuntimeServicesInfo | null,
  query?: string,
  hasActiveMetaProfile?: boolean,
): AgentSettingsPayload {
  const agentSettings = toRecord(settings.agent_settings);
  const llm = buildNormalizedLlmSettings(agentSettings.llm);

  // Stream assistant tokens (parity with ACP agents). The agent-server only
  // emits StreamingDeltaEvents for SDK LLM agents when an LLM has stream=True.
  llm.stream = true;

  const mcpConfig = toRecord(agentSettings.mcp_config);
  if (Object.keys(mcpConfig).length === 0) {
    delete agentSettings.mcp_config;
  }

  delete agentSettings.acp_server;
  for (const key of ACP_SETTINGS_KEYS) {
    delete agentSettings[key];
  }
  // ``acp_env`` is no longer a forwarded ACP setting (provider creds ride the
  // Secrets panel), but a legacy value may linger on persisted settings —
  // scrub it so it never leaks onto the OpenHands payload.
  delete agentSettings.acp_env;

  return {
    ...agentSettings,
    llm,
    agent_context: buildAgentContext(
      agentSettings,
      runtimeServicesInfo,
      toSkillEnablement(settings),
      findInvokedCatalogSkill(query),
      settings.run_router_at_conversation_start,
      hasActiveMetaProfile,
      buildGitIdentitySystemSuffix(settings),
    ),
    tools: getAgentTools(agentSettings),
  };
}

export function buildConfiguredAgentSettings(
  settings: Settings,
  runtimeServicesInfo?: RuntimeServicesInfo | null,
  query?: string,
  hasActiveMetaProfile?: boolean,
): AgentSettingsPayload {
  return isAcpAgent(settings)
    ? buildConfiguredAcpAgentSettings(
        settings,
        runtimeServicesInfo,
        query,
        hasActiveMetaProfile,
      )
    : buildConfiguredOpenHandsAgentSettings(
        settings,
        runtimeServicesInfo,
        query,
        hasActiveMetaProfile,
      );
}

export function buildConfiguredConversationSettings(options: {
  settings: Settings;
  query?: string;
  conversationInstructions?: string;
  plugins?: PluginSpec[];
  workingDir?: string;
  executionRuntime?: AgentServerInfo["execution_runtime"];
}): ConversationSettingsPayload {
  const {
    settings,
    query,
    conversationInstructions,
    plugins,
    workingDir,
    executionRuntime,
  } = options;
  const conversationSettings = toRecord(settings.conversation_settings);
  const initialMessage = buildInitialMessage(query, conversationInstructions);

  CONVERSATION_SETTINGS_METADATA_KEYS.forEach(
    (key) => delete conversationSettings[key],
  );

  const workspace: WorkspacePayload =
    executionRuntime === "docker"
      ? {
          kind: "DockerExecutionWorkspace",
          working_dir: DOCKER_EXECUTION_WORKING_DIR,
        }
      : {
          kind: "LocalWorkspace",
          working_dir: workingDir ?? getAgentServerWorkingDir(),
        };
  const payload: ConversationSettingsPayload = {
    ...conversationSettings,
    workspace,
    ...(initialMessage ? { initial_message: initialMessage } : {}),
    ...(plugins?.length
      ? {
          plugins: plugins.map((plugin) => ({
            source: plugin.source,
            ...(plugin.ref ? { ref: plugin.ref } : {}),
            ...(plugin.repo_path ? { repo_path: plugin.repo_path } : {}),
          })),
        }
      : {}),
  };

  return payload;
}
