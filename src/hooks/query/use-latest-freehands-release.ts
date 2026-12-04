import { useQuery } from "@tanstack/react-query";
import { fetchLatestFreeHandsRelease } from "#/api/freehands-releases";
import { APP_UPDATE_QUERY_KEYS } from "./query-keys";

/**
 * Latest FreeHands GitHub release, used by the Android update card. Failures
 * stay quiet; the card renders an inline "could not check" state.
 */
export function useLatestFreeHandsRelease({
  enabled = true,
}: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: [...APP_UPDATE_QUERY_KEYS.latestVersion, "freehands-github"],
    queryFn: ({ signal }) => fetchLatestFreeHandsRelease(signal),
    enabled,
    retry: false,
    // Android resumes the WebView as a window focus; re-check then so a
    // release published while the app was backgrounded appears without a
    // restart.
    refetchOnWindowFocus: "always",
    staleTime: 1000 * 60 * 15,
    meta: { disableToast: true },
  });
}
