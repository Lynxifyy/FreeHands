// @spec WUP-001 — Resolve relative working dirs against /api/file/home
import AgentServerConversationService from "#/api/conversation-service/agent-server-conversation-service.api";
import { getAgentServerWorkingDir } from "#/api/agent-server-config";
import {
  type AgentServerClientOverrides,
  getAgentServerClientOptions,
} from "#/api/agent-server-client-options";
import {
  getAgentServerProcessDir,
  resolveAbsoluteAgentServerPath,
} from "#/api/agent-server-home";
import type { AppConversation } from "#/api/conversation-service/agent-server-conversation-service.types";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function getSafeUploadFileName(fileName: string): string {
  const parts = fileName.split(/[\\/]+/).filter(Boolean);
  const safeName = parts[parts.length - 1];

  if (!safeName || safeName === "." || safeName === "..") {
    throw new Error("Invalid file name");
  }

  return safeName;
}

/**
 * Resolve `workingDir` to an absolute path the agent-server's file APIs
 * accept. Relative paths are joined against `/api/file/home` (cached per
 * backend); absolute paths pass through.
 */
export async function resolveAbsoluteWorkspacePath(
  workingDir: string,
  overrides: AgentServerClientOverrides = {},
): Promise<string> {
  return resolveAbsoluteAgentServerPath(workingDir, overrides);
}

const OUTSIDE_WORKSPACE_PATTERN = /must be inside the conversation workspace/i;

/** True when the agent-server rejected an upload path for leaving the workspace. */
export function isOutsideConversationWorkspaceError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return OUTSIDE_WORKSPACE_PATTERN.test(message);
}

/**
 * Build the absolute destination path for a file upload, resolving the
 * working-dir leg via {@link resolveAbsoluteWorkspacePath}.
 */
export async function buildWorkspaceUploadPath(
  fileName: string,
  workingDir: string,
  overrides: AgentServerClientOverrides = {},
): Promise<string> {
  const safeName = getSafeUploadFileName(fileName);
  const absoluteDir = await resolveAbsoluteWorkspacePath(workingDir, overrides);
  return `${absoluteDir.replace(/[/\\]+$/, "")}/${safeName}`;
}

/**
 * Candidate absolute *directories* a file upload may land in, best first.
 *
 * The agent-server only accepts a destination inside the conversation
 * workspace, and it computes that workspace as `Path(working_dir).resolve()`
 * — which anchors a *relative* `working_dir` at the server's own process
 * directory, not at `Path.home()`. Those differ whenever the server runs from
 * a data dir (the launcher starts it in `<state>/workspaces`), and the
 * mismatch is what surfaced as "file sending is broken" with a 422 "path must
 * be inside the conversation workspace": every home-anchored guess was
 * rejected.
 *
 * So the process directory leads the list, and the home/root anchors stay as
 * fallbacks for backends where bash is unavailable or the server does anchor
 * relative dirs at home. Absolute working dirs need no fallback.
 */
export async function buildWorkspaceUploadDirCandidates(
  workingDir: string,
  overrides: AgentServerClientOverrides = {},
): Promise<string[]> {
  const trimmed = workingDir.replace(/[/\\]+$/, "");
  if (trimmed && /^(?:[a-zA-Z]:|[\\/])/.test(trimmed)) return [trimmed];

  const homeAnchored = await resolveAbsoluteWorkspacePath(trimmed, overrides);
  if (!trimmed) return [homeAnchored];

  const processDir = await getAgentServerProcessDir(overrides);
  const processAnchored = processDir
    ? `${processDir.replace(/[/\\]+$/, "")}/${trimmed}`
    : null;
  return [
    ...new Set(
      [processAnchored, homeAnchored, `/${trimmed}`].filter(
        (dir): dir is string => Boolean(dir),
      ),
    ),
  ];
}

/** Join one of {@link buildWorkspaceUploadDirCandidates} with a file name. */
export function buildWorkspaceUploadPathIn(
  directory: string,
  fileName: string,
): string {
  return `${directory.replace(/[/\\]+$/, "")}/${getSafeUploadFileName(fileName)}`;
}

/** Candidate absolute destination paths for one uploaded file, best first. */
export async function buildWorkspaceUploadPathCandidates(
  fileName: string,
  workingDir: string,
  overrides: AgentServerClientOverrides = {},
): Promise<string[]> {
  const directories = await buildWorkspaceUploadDirCandidates(
    workingDir,
    overrides,
  );
  return directories.map((directory) =>
    buildWorkspaceUploadPathIn(directory, fileName),
  );
}

/**
 * Resolve the working directory for a file upload into a conversation's
 * workspace.
 *
 * **Returns the raw working dir string** — which may be relative (e.g.
 * `workspace/project/<hex>`) when the default `DEFAULT_WORKING_DIR` is in
 * use. Callers that need an actual filesystem-absolute path (e.g. to pass to
 * the agent-server's `/api/file/upload` endpoint) **must** funnel this result
 * through {@link buildWorkspaceUploadPath}, which calls
 * {@link resolveAbsoluteWorkspacePath} to anchor any relative segment against
 * the agent-server's home directory.
 *
 * Why not resolve here? Because this function is also called by cloud-runtime
 * upload paths where the overrides (conversationUrl, sessionApiKey) aren't
 * available until {@link uploadFilesToConversation} assembles them. Keeping
 * the resolution step in {@link buildWorkspaceUploadPath} means both the
 * local and cloud legs share a single resolution point with the correct
 * override context.
 *
 * The agent-server rejects any path outside the conversation's runtime
 * workspace ("path must be inside the conversation workspace"), and the
 * folder a user attached at creation time (`selected_workspace`) is *not*
 * that workspace — a conversation may run in a per-conversation worktree, in
 * a different mount, or in the server's default workspace. So the runtime
 * `workspace.working_dir` is the only safe anchor.
 */
export async function resolveConversationUploadWorkingDir(
  conversationId: string,
  currentConversation?: AppConversation | null,
): Promise<string> {
  if (
    currentConversation?.id === conversationId &&
    currentConversation.workspace?.working_dir?.trim()
  ) {
    return currentConversation.workspace.working_dir.trim();
  }

  if (UUID_PATTERN.test(conversationId)) {
    return AgentServerConversationService.resolveConversationWorkingDir(
      conversationId,
    );
  }

  return getAgentServerWorkingDir();
}

// Re-export so callers can construct overrides matching what
// {@link buildWorkspaceUploadPath} expects without importing two modules.
export type { AgentServerClientOverrides };
export { getAgentServerClientOptions };
