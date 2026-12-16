import { describe, expect, it, vi, afterEach, beforeEach } from "vitest";
import React from "react";
import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useDeleteLlmProfile } from "#/hooks/mutation/use-delete-llm-profile";
import ProfilesService from "#/api/profiles-service/profiles-service.api";
import AgentProfilesService from "#/api/agent-profiles-service/agent-profiles-service.api";
import SettingsService from "#/api/settings-service/settings-service.api";
import {
  LLM_PROFILES_QUERY_KEYS,
  SETTINGS_QUERY_KEYS,
} from "#/hooks/query/query-keys";

vi.mock("#/api/profiles-service/profiles-service.api");
vi.mock("#/api/agent-profiles-service/agent-profiles-service.api");
vi.mock("#/api/settings-service/settings-service.api");

describe("useDeleteLlmProfile", () => {
  let queryClient: QueryClient;
  let wrapper: ({
    children,
  }: {
    children: React.ReactNode;
  }) => React.ReactElement;

  beforeEach(() => {
    queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    });
    wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(
        QueryClientProvider,
        { client: queryClient },
        children,
      );
    vi.mocked(AgentProfilesService.listProfiles).mockResolvedValue({
      profiles: [],
      active_agent_profile_id: null,
    } as never);
  });

  afterEach(() => {
    queryClient.clear();
    vi.clearAllMocks();
  });

  it("calls ProfilesService.deleteProfile with name", async () => {
    vi.mocked(ProfilesService.deleteProfile).mockResolvedValue({
      name: "old-profile",
      message: "Profile deleted",
    });

    const { result } = renderHook(() => useDeleteLlmProfile(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync("old-profile");
    });

    expect(ProfilesService.deleteProfile).toHaveBeenCalledWith("old-profile");
  });

  it("invalidates LLM_PROFILES_QUERY_KEYS.all on success", async () => {
    vi.mocked(ProfilesService.deleteProfile).mockResolvedValue({
      name: "deleted-profile",
      message: "Profile deleted",
    });

    queryClient.setQueryData(LLM_PROFILES_QUERY_KEYS.all, {
      profiles: [
        {
          name: "deleted-profile",
          model: "gpt-4",
          base_url: null,
          api_key_set: true,
        },
      ],
    });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const invalidateCacheSpy = vi.spyOn(SettingsService, "invalidateCache");

    const { result } = renderHook(() => useDeleteLlmProfile(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync("deleted-profile");
    });

    // Verifies all three cache invalidations occur on success
    expect(invalidateCacheSpy).toHaveBeenCalled();
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: LLM_PROFILES_QUERY_KEYS.all,
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: SETTINGS_QUERY_KEYS.personal(),
    });
  });

  it("clears a deleted local title profile preference", async () => {
    vi.mocked(ProfilesService.deleteProfile).mockResolvedValue({
      name: "Titles",
      message: "Profile deleted",
    });
    vi.mocked(SettingsService.getSettings).mockResolvedValue({
      title_llm_profile: "Titles",
    } as never);

    const { result } = renderHook(() => useDeleteLlmProfile(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync("Titles");
    });

    expect(SettingsService.saveSettings).toHaveBeenCalledWith({
      title_llm_profile: null,
    });
  });

  it("repoints agent profiles that cite the profile and retries after a 409", async () => {
    const conflict = Object.assign(new Error("HTTP request failed (409)"), {
      name: "HttpError",
      status: 409,
    });
    vi.mocked(ProfilesService.deleteProfile)
      .mockRejectedValueOnce(conflict)
      .mockResolvedValue({ name: "active-profile", message: "Profile deleted" });
    vi.mocked(ProfilesService.listProfiles).mockResolvedValue({
      profiles: [
        { name: "active-profile" },
        { name: "survivor-profile" },
      ],
      active_profile: "active-profile",
    } as never);
    vi.mocked(AgentProfilesService.listProfiles).mockResolvedValue({
      profiles: [
        {
          id: "oli-id",
          name: "Oli",
          agent_kind: "openhands",
          revision: 1,
          llm_profile_ref: "active-profile",
          mcp_server_refs: null,
        },
      ],
      active_agent_profile_id: "oli-id",
    } as never);
    vi.mocked(AgentProfilesService.getProfile).mockResolvedValue({
      profile: {
        id: "oli-id",
        name: "Oli",
        agent_kind: "openhands",
        revision: 1,
        llm_profile_ref: "active-profile",
        mcp_server_refs: null,
      },
    } as never);
    vi.mocked(AgentProfilesService.saveProfile).mockResolvedValue({
      name: "Oli",
      message: "saved",
    } as never);

    const { result } = renderHook(() => useDeleteLlmProfile(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync("active-profile");
    });

    expect(AgentProfilesService.saveProfile).toHaveBeenCalledWith(
      "Oli",
      expect.objectContaining({ llm_profile_ref: "survivor-profile" }),
    );
    expect(ProfilesService.deleteProfile).toHaveBeenCalledTimes(2);
    expect(ProfilesService.deleteProfile).toHaveBeenLastCalledWith(
      "active-profile",
    );
  });

  it("deletes in a single request when nothing references the profile", async () => {
    vi.mocked(ProfilesService.deleteProfile).mockResolvedValue({
      name: "unused-profile",
      message: "Profile deleted",
    });

    const { result } = renderHook(() => useDeleteLlmProfile(), { wrapper });

    await act(async () => {
      await result.current.mutateAsync("unused-profile");
    });

    expect(AgentProfilesService.saveProfile).not.toHaveBeenCalled();
    expect(ProfilesService.listProfiles).not.toHaveBeenCalled();
    expect(ProfilesService.deleteProfile).toHaveBeenCalledTimes(1);
    expect(ProfilesService.deleteProfile).toHaveBeenCalledWith(
      "unused-profile",
    );
  });

  it("does not repoint when no other LLM profile survives", async () => {
    const conflict = Object.assign(new Error("HTTP request failed (409)"), {
      name: "HttpError",
      status: 409,
    });
    vi.mocked(ProfilesService.deleteProfile).mockRejectedValue(conflict);
    vi.mocked(ProfilesService.listProfiles).mockResolvedValue({
      profiles: [{ name: "only-profile" }],
      active_profile: "only-profile",
    } as never);
    vi.mocked(AgentProfilesService.listProfiles).mockResolvedValue({
      profiles: [
        {
          id: "oli-id",
          name: "Oli",
          agent_kind: "openhands",
          revision: 1,
          llm_profile_ref: "only-profile",
          mcp_server_refs: null,
        },
      ],
      active_agent_profile_id: "oli-id",
    } as never);

    const { result } = renderHook(() => useDeleteLlmProfile(), { wrapper });

    await expect(
      act(async () => {
        await result.current.mutateAsync("only-profile");
      }),
    ).rejects.toThrow();

    expect(AgentProfilesService.saveProfile).not.toHaveBeenCalled();
  });

  it("handles delete errors", async () => {
    const error = new Error("Profile not found");
    vi.mocked(ProfilesService.deleteProfile).mockRejectedValue(error);

    const { result } = renderHook(() => useDeleteLlmProfile(), { wrapper });

    await expect(
      act(async () => {
        await result.current.mutateAsync("nonexistent-profile");
      }),
    ).rejects.toThrow("Profile not found");

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });
  });
});
