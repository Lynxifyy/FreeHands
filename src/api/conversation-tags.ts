/**
 * Conversation tag keys and the display projection used by the conversation
 * card, chips, hovercard and list helpers.
 *
 * Split out of `agent-server-adapter.ts`: the adapter owns the API surface, and
 * these are pure `string` constants and one filter/sort over a record, so the
 * presentation components no longer import the whole adapter to read a tag.
 */

import {
  AUTOMATION_DRAFT_ID_TAG_KEY,
  AUTOMATION_EDIT_ID_TAG_KEY,
  AUTOMATION_MATERIALIZED_DRAFT_ID_TAG_KEY,
  AUTOMATION_SETUP_TAG_KEY,
} from "#/utils/automation-draft-tags";
import { LOCAL_PLANNER_PARENT_TAG_KEY } from "#/utils/plan-file";

export const ACP_SERVER_TAG_KEY = "acpserver";
export const CLIENT_SOURCE_TAG_KEY = "clientsource";
export const AGENT_CANVAS_SOURCE = "agentcanvas";

export const AUTOMATION_TRIGGER_TAG_KEY = "automationtrigger";
export const AUTOMATION_ID_TAG_KEY = "automationid";
export const AUTOMATION_NAME_TAG_KEY = "automationname";
export const AUTOMATION_RUN_ID_TAG_KEY = "automationrunid";

/**
 * Tag keys stamped on conversations created by automation runs (see the SDK's
 * `RemoteWorkspace.default_conversation_tags`). The presence of any of these
 * marks a conversation as automation-born.
 */
export const AUTOMATION_TAG_KEYS: readonly string[] = [
  AUTOMATION_TRIGGER_TAG_KEY,
  AUTOMATION_ID_TAG_KEY,
  AUTOMATION_NAME_TAG_KEY,
  AUTOMATION_RUN_ID_TAG_KEY,
];

/**
 * Conversation tag keys that must not appear as generic chips / hovercard
 * rows. Each is either already surfaced by a first-class UI source or is
 * internal routing data:
 * - ``acpserver`` → ACP provider chip
 * - ``clientsource`` → telemetry attribution
 * - ``title`` → conversation card heading
 * - git / repo / branch / workspace stamps → repo-branch metadata + directory
 *   footer / hovercard rows (``selected_repository``, ``selected_branch``,
 *   ``git_provider``, ``workspace.working_dir``)
 * - the automation family (``automationtrigger`` / ``automationid`` /
 *   ``automationname`` / ``automationrunid``) → provenance the SDK stamps at
 *   creation; the conversation panel's automation filter is its first-class
 *   UI source. The tag surface is user organization data, so machine stamps
 *   stay out of it — and users can't edit or spoof automation classification.
 * - ``localplannerparent`` → internal routing for the local planner; already
 *   surfaced by the hidden-from-list planner filter
 * - ``automationsetup`` → user-visible setup-mode marker so users can find
 *   setup conversations and filter by them
 * - ``automationdraftid`` / ``automationmaterializeddraftid`` → internal
 *   routing for resuming server-backed automation setup drafts (the last one
 *   links a resumed conversation to the automation materialized from its draft)
 * - ``automationeditid`` → the saved automation this setup page is editing
 */
export const RESERVED_CONVERSATION_TAG_KEYS: ReadonlySet<string> = new Set([
  ACP_SERVER_TAG_KEY,
  CLIENT_SOURCE_TAG_KEY,
  AUTOMATION_TRIGGER_TAG_KEY,
  AUTOMATION_ID_TAG_KEY,
  AUTOMATION_NAME_TAG_KEY,
  AUTOMATION_RUN_ID_TAG_KEY,
  AUTOMATION_DRAFT_ID_TAG_KEY,
  AUTOMATION_MATERIALIZED_DRAFT_ID_TAG_KEY,
  AUTOMATION_EDIT_ID_TAG_KEY,
  "title",
  "git_provider",
  "repo_name",
  "repo",
  "repository",
  "selected_branch",
  "branch",
  "archiveworkspacepath",
  "workspace",
  "working_dir",
  // Implementation detail: a conversation can be launched from an agent
  // profile, but its id/revision are not user-facing metadata and must not
  // leak into the tag-chip row on conversation cards.
  "agent_profile_id",
  "agent_profile_version",
  "agentprofileid",
  "agentprofileversion",
  "profile_id",
  "profile_version",
  LOCAL_PLANNER_PARENT_TAG_KEY,
]);

/**
 * High-signal tag keys shown first in the chip row (before A–Z). Automation
 * setup mode should be easy to spot and filter; automations often stamp
 * ``origin``; remaining free-form tags sort alphabetically.
 */
export const PRIORITY_CONVERSATION_TAG_KEYS: readonly string[] = [
  AUTOMATION_SETUP_TAG_KEY,
  "origin",
];

/**
 * User-facing subset of a conversation's server-side tags: everything except
 * {@link RESERVED_CONVERSATION_TAG_KEYS}, as stable ``[key, value]`` entries.
 * Priority keys come first (in {@link PRIORITY_CONVERSATION_TAG_KEYS} order);
 * the rest sort A–Z so chip order doesn't shuffle between refetches.
 */
export function getDisplayConversationTags(
  tags: Record<string, string> | null | undefined,
): Array<[string, string]> {
  if (!tags) {
    return [];
  }
  // Both the reserved-key check and the priority lookup must see the same
  // normalized key: a cloud backend can stamp ``Origin`` / `` origin``, and
  // ranking those off the raw key would silently drop them out of first place.
  const priorityRank = (key: string): number => {
    const index = PRIORITY_CONVERSATION_TAG_KEYS.indexOf(
      key.trim().toLowerCase(),
    );
    return index === -1 ? Number.POSITIVE_INFINITY : index;
  };

  return Object.entries(tags)
    .filter(
      ([key, value]) =>
        !RESERVED_CONVERSATION_TAG_KEYS.has(key.trim().toLowerCase()) &&
        typeof value === "string" &&
        // Bare tags (empty value) are displayable — chips/tooltips render
        // the key. Whitespace-only values stay dropped (raw-write junk).
        (value === "" || value.trim().length > 0),
    )
    .sort(([a], [b]) => {
      const aRank = priorityRank(a);
      const bRank = priorityRank(b);
      if (aRank !== bRank) {
        return aRank - bRank;
      }
      return a.localeCompare(b);
    });
}
