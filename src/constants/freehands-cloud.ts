/**
 * The hosted service FreeHands connects to when the user picks the Cloud
 * backend. Operators of a self-hosted FreeHands deployment override it with
 * `VITE_FREEHANDS_CLOUD_HOST`; otherwise the existing OpenHands-compatible
 * host is used so current deployments keep working.
 */
function runtimeCloudHost(): string | undefined {
  if (typeof window === "undefined") return undefined;
  const value = (window as { __FREEHANDS_CLOUD_HOST__?: unknown })
    .__FREEHANDS_CLOUD_HOST__;
  return typeof value === "string" ? value.trim() || undefined : undefined;
}

export const FREEHANDS_CLOUD_HOST =
  runtimeCloudHost() ||
  (import.meta.env.VITE_FREEHANDS_CLOUD_HOST as string | undefined)?.trim() ||
  "https://app.all-hands.dev";

export const FREEHANDS_CLOUD_NAME = "FreeHands Cloud";
