import { useMutation, useQueryClient } from "@tanstack/react-query";
import ProfilesService from "#/api/profiles-service/profiles-service.api";
import AgentProfilesService from "#/api/agent-profiles-service/agent-profiles-service.api";
import SettingsService from "#/api/settings-service/settings-service.api";
import {
  LLM_PROFILES_QUERY_KEYS,
  SETTINGS_QUERY_KEYS,
} from "#/hooks/query/query-keys";
import { getActiveBackend } from "#/api/backend-registry/active-store";
import { isSdkHttpError } from "#/utils/sdk-http-error";

/**
 * Point every agent profile that cites `deletedName` at a surviving LLM
 * profile.
 *
 * The agent-server refuses to delete a profile an agent profile still
 * references (`llm_profile_ref`, HTTP 409). Oli is pinned to the active LLM
 * profile (see `useSyncOliLlmProfile`), so without this the active profile —
 * the one users try to delete most — could never be deleted. When no other
 * profile exists the referrers are left alone and the server's own 409
 * explains why the delete is refused.
 */
async function repointAgentProfilesFrom(deletedName: string): Promise<void> {
  const { profiles: agentProfiles } = await AgentProfilesService.listProfiles();
  const referrers = agentProfiles.filter(
    (profile) => profile.llm_profile_ref === deletedName,
  );
  if (referrers.length === 0) return;

  const { profiles, active_profile: activeProfile } =
    await ProfilesService.listProfiles();
  const survivors = profiles.filter((profile) => profile.name !== deletedName);
  const replacement =
    survivors.find((profile) => profile.name === activeProfile)?.name ??
    survivors[0]?.name;
  if (!replacement) return;

  for (const referrer of referrers) {
    const { profile } = await AgentProfilesService.getProfile(referrer.name);
    if (profile.agent_kind !== "openhands") continue;
    if (profile.llm_profile_ref === replacement) continue;
    await AgentProfilesService.saveProfile(referrer.name, {
      ...profile,
      llm_profile_ref: replacement,
    });
  }
}

async function deleteProfileRepointingReferrers(name: string) {
  try {
    return await ProfilesService.deleteProfile(name);
  } catch (error) {
    // 409: an agent profile still cites this profile. Repoint those at a
    // survivor and retry once.
    if (!isSdkHttpError(error) || error.status !== 409) throw error;
    await repointAgentProfilesFrom(name);
    return ProfilesService.deleteProfile(name);
  }
}

export function useDeleteLlmProfile() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (name: string) => deleteProfileRepointingReferrers(name),
    onSuccess: async (_response, name) => {
      if (getActiveBackend().backend.kind === "local") {
        const settings = await SettingsService.getSettings();
        if (settings?.title_llm_profile === name) {
          await SettingsService.saveSettings({ title_llm_profile: null });
        }
      }
      // Invalidate the SettingsService internal cache so getSettingsForConversation
      // fetches fresh settings after the profile is deleted (backend may have
      // deactivated it or reset agent_settings.llm)
      SettingsService.invalidateCache();
      await queryClient.invalidateQueries({
        queryKey: LLM_PROFILES_QUERY_KEYS.all,
      });
      // Use personal() scope for consistency with other settings hooks
      await queryClient.invalidateQueries({
        queryKey: SETTINGS_QUERY_KEYS.personal(),
      });
    },
    // Consumers handle errors with try-catch and manual toasts; disable global toast
    meta: { disableToast: true },
  });
}
