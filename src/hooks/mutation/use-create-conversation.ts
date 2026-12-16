import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AppConversation,
  AppConversationPage,
  PluginSpec,
} from "#/api/conversation-service/agent-server-conversation-service.types";
import { SuggestedTask } from "#/utils/types";
import { Provider } from "#/types/settings";
import { useTracking } from "#/hooks/use-tracking";
import { useLlmProfiles } from "#/hooks/query/use-llm-profiles";
import { useAgentProfiles } from "#/hooks/query/use-agent-profiles";
import { useSettings } from "#/hooks/query/use-settings";
import { useMetaProfiles } from "#/hooks/query/use-meta-profiles";
import { useActiveBackend } from "#/contexts/active-backend-context";
import { type InstalledPluginInfo } from "#/api/plugins-management-service";
import { PLUGINS_QUERY_KEYS } from "#/hooks/query/query-keys";
import { useStartTasksStore } from "#/stores/start-tasks-store";
import { launchConversation } from "#/hooks/mutation/resolve-conversation-launch";
import { getAgentServerClientOptions } from "#/api/agent-server-client-options";
import { pluginReferenceKey } from "#/utils/plugin-display";
import {
  mergeStoredConversationMetadata,
  toPluginCoordinates,
  type WorkspaceMode,
} from "#/api/conversation-metadata-store";

/**
 * The session key of the local agent server, or `null` when no local backend
 * is registered. A missing key only costs the socket its first auth frame;
 * `useWebSocket` sends it once the key resolves.
 */
function readLocalSessionApiKey(): string | null {
  try {
    return getAgentServerClientOptions().apiKey ?? null;
  } catch {
    return null;
  }
}

export interface CreateConversationVariables {
  query?: string;
  automationSetup?: boolean;
  automationSetupTags?: Record<string, string>;
  repository?: {
    name: string;
    gitProvider: Provider;
    branch?: string;
  };
  suggestedTask?: SuggestedTask;
  conversationInstructions?: string;
  parentConversationId?: string;
  agentType?: "default" | "plan";
  plugins?: PluginSpec[];
  workingDir?: string;
  workspaceMode?: WorkspaceMode;
  // Launch from a specific AgentProfile (local backend). When omitted, the
  // active AgentProfile (if any) is used so home-composed conversations
  // launch from the user's selected profile (#3727).
  agentProfileId?: string;
  entryPoint?: string; // analytics only; not forwarded to the service
}

export const CREATE_CONVERSATION_MUTATION_KEY = ["create-conversation"];

interface CreateConversationResponse {
  conversation_id: string;
  session_api_key: string | null;
  url: string | null;
  task_id?: string;
}

interface UseCreateConversationOptions {
  /**
   * Set by callers that report a failed create themselves, so the global
   * mutation error toast doesn't repeat it.
   */
  disableToast?: boolean;
}

export const useCreateConversation = ({
  disableToast = false,
}: UseCreateConversationOptions = {}) => {
  const queryClient = useQueryClient();
  const { trackConversationCreated } = useTracking();
  // Warm the profile caches — the launch awaits the same queries via
  // ensureQueryData, so a warm cache makes home-launch instant. The hooks'
  // maybe-unresolved data is deliberately NOT read at launch time: activation
  // is pointer-only (it never writes agent_settings), so racing a cold cache
  // into the agent_settings fallback would silently launch the wrong agent.
  const { backend, orgId } = useActiveBackend();
  useLlmProfiles();
  useAgentProfiles();
  // Read the "Run on first message" toggle from the warmed settings
  // query so the cloud path can stamp the router instruction without a
  // settings round-trip at conversation creation. The local path reads the
  // toggle from its own settings fetch inside the encrypted-settings builder.
  const { data: settings } = useSettings();
  // The active meta-profile gates the suffix on the cloud path: with no
  // active router the agent-server does not attach `route_task_to_model`, so
  // emitting the instruction would tell the agent to call a tool it lacks.
  const { data: metaProfiles } = useMetaProfiles();

  return useMutation({
    mutationKey: CREATE_CONVERSATION_MUTATION_KEY,
    meta: { disableToast },
    mutationFn: async (
      variables: CreateConversationVariables,
    ): Promise<CreateConversationResponse> => {
      const {
        query,
        automationSetup,
        automationSetupTags,
        conversationInstructions,
        plugins,
        repository,
        workingDir,
        workspaceMode,
        parentConversationId,
        agentType,
        agentProfileId,
      } = variables;

      // The active AgentProfile is the default launch profile for new
      // conversations (#3727), on both local and cloud. sandboxId is unused
      // here.
      const conversation = await launchConversation(
        {
          queryClient,
          backendId: backend.id,
          orgId,
          isCloud: backend.kind === "cloud",
          agentProfileId,
        },
        {
          initialUserMsg: query,
          automationSetup,
          ...(automationSetupTags ? { automationSetupTags } : {}),
          conversationInstructions,
          plugins,
          metadata: repository
            ? {
                selected_repository: repository.name,
                selected_branch: repository.branch ?? null,
                git_provider: repository.gitProvider,
              }
            : null,
          workingDirOverride: workingDir,
          workspaceMode,
          parentConversationId,
          agentType,
          // Only stamp the toggle when it's on so the default path stays
          // byte-identical to the legacy launch (and the e2e snapshot tests
          // that assert the exact createConversation payload). The active
          // meta-profile gates the suffix: no router attached means no
          // route-at-start instruction, even if the toggle was left on.
          ...(settings?.run_router_at_conversation_start
            ? {
                runRouterAtConversationStart: true,
                hasActiveMetaProfile: !!metaProfiles?.active_meta_profile,
              }
            : {}),
        },
      );

      // Cloud conversations have no app_conversation_id until the sandbox is
      // READY.
      const localConversationId = conversation.app_conversation_id;
      // Snapshot the conversation's plugins into client-side metadata so the
      // in-conversation plugins view can show what's loaded (coordinates only
      // — strip parameters, which may carry secrets). The agent-server doesn't
      // return a live conversation's loaded plugins, so this snapshot is the
      // source for that view. Two sources, deduped by coordinates:
      //   1. plugins explicitly attached at creation (e.g. the /launch flow);
      //   2. enabled installed plugins, which the SDK auto-loads into every new
      //      local conversation (see use-set-plugin-enabled).
      const explicitPlugins = plugins?.map(toPluginCoordinates) ?? [];
      let attachedPlugins: PluginSpec[] = explicitPlugins;
      if (localConversationId) {
        // Read the already-warmed plugin list only. Fetching it here put a
        // whole extra round-trip on the blocking create path for metadata
        // that is purely informational.
        const installed =
          queryClient.getQueryData<InstalledPluginInfo[]>([
            ...PLUGINS_QUERY_KEYS.installed,
            backend.id,
            orgId,
          ]) ?? [];
        const seen = new Set(explicitPlugins.map(pluginReferenceKey));
        const enabledInstalled = installed
          .filter((plugin) => plugin.enabled)
          .map((plugin) => ({
            source: plugin.source,
            ref: plugin.resolved_ref ?? null,
            repo_path: plugin.repo_path ?? null,
            // Keep the human-friendly name so the plugins view shows e.g.
            // "city-weather" rather than deriving "local" from the source.
            name: plugin.name,
          }))
          .filter((plugin) => !seen.has(pluginReferenceKey(plugin)));
        attachedPlugins = [...explicitPlugins, ...enabledInstalled];
      }
      // Merge so the metadata the launch just persisted is preserved.
      if (localConversationId && attachedPlugins.length) {
        mergeStoredConversationMetadata(localConversationId, {
          plugins: attachedPlugins,
        });
      }

      // OpenHands cloud pattern: when the start task isn't immediately
      // READY (cloud sandbox is still provisioning),
      // app_conversation_id is null. We return a `task-{id}` URL so the
      // conversation route's useTaskPolling can drive it to READY and
      // then redirect to the real `/conversations/{app_conversation_id}`.
      const conversationId = conversation.app_conversation_id
        ? conversation.app_conversation_id
        : `task-${conversation.id}`;

      if (!conversation.app_conversation_id) {
        useStartTasksStore.getState().addTask(conversation.id);
      }

      // A local conversation's key is the backend's, known before the detail
      // refetch lands. Seeding the optimistic record with `null` opened its
      // session socket unauthenticated: the server dropped the connection on
      // the first user message and no message could be delivered until the
      // record refetched. Cloud conversations authenticate by cookie.
      const sessionApiKey =
        backend.kind === "cloud" ? null : readLocalSessionApiKey();

      return {
        conversation_id: conversationId,
        session_api_key: sessionApiKey,
        url: conversation.agent_server_url,
        task_id: conversation.id,
      };
    },
    onSuccess: async (data, variables) => {
      trackConversationCreated({
        conversationId: data.conversation_id,
        taskId: data.task_id,
        hasRepository: !!variables.repository,
        gitProvider: variables.repository?.gitProvider,
        hasWorkspace: !!variables.workingDir,
        workspaceMode: variables.workspaceMode,
        hasInitialQuery: !!variables.query,
        agentType: variables.agentType,
        hasParentConversation: !!variables.parentConversationId,
        entryPoint: variables.entryPoint,
      });

      // Seed the conversation detail and list so the route and sidebar render
      // immediately while the background refetch confirms the server state.
      if (!data.conversation_id.startsWith("task-")) {
        const now = new Date().toISOString();
        const optimisticConversation: AppConversation = {
          id: data.conversation_id,
          created_by_user_id: null,
          selected_repository: variables.repository?.name ?? null,
          selected_branch: variables.repository?.branch ?? null,
          git_provider: variables.repository?.gitProvider ?? null,
          title: variables.query?.trim().slice(0, 80) || null,
          trigger: null,
          pr_number: [],
          llm_model: null,
          metrics: null,
          created_at: now,
          updated_at: now,
          execution_status: null,
          conversation_url: data.url,
          session_api_key: data.session_api_key,
          sandbox_id: null,
          sub_conversation_ids: [],
        };
        queryClient.setQueryData(
          ["user", "conversation", data.conversation_id, backend.id, orgId],
          (existing: AppConversation | null | undefined) =>
            existing ?? optimisticConversation,
        );
        queryClient.setQueriesData<{
          pages: AppConversationPage[];
          pageParams: unknown[];
        }>({ queryKey: ["user", "conversations", "paginated"] }, (existing) => {
          if (!existing?.pages?.length) return existing;
          const alreadyListed = existing.pages.some((page) =>
            page.items.some((item) => item.id === data.conversation_id),
          );
          if (alreadyListed) return existing;
          return {
            ...existing,
            pages: [
              {
                ...existing.pages[0],
                items: [optimisticConversation, ...existing.pages[0].items],
              },
              ...existing.pages.slice(1),
            ],
          };
        });
      }

      // Invalidate (rather than remove) so the existing paginated list stays
      // rendered while a background refetch picks up the new conversation.
      // `removeQueries` would wipe the cache and force the panel back to its
      // initial loading state, dropping loaded pages and scroll position.
      queryClient.invalidateQueries({
        queryKey: ["user", "conversations"],
      });
      // The cloud path returns a start task (no app_conversation_id
      // yet); the sidebar surfaces those via `useStartTasks` which doesn't
      // poll, so invalidate it explicitly so the in-flight task shows up
      // in the conversation list immediately.
      queryClient.invalidateQueries({
        queryKey: ["start-tasks"],
      });
    },
  });
};
