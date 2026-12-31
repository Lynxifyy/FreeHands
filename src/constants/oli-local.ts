import { I18nKey } from "#/i18n/declaration";

/** Where `oli-core --serve-ws` listens by default. */
export const OLI_DEFAULT_ENDPOINT = "ws://127.0.0.1:4173";

/** Bearer token the daemon prints on start, kept per browser session. */
export const OLI_TOKEN_STORAGE_KEY = "oli-local-token";

/** Which engine the /oli page is driving. */
export const OLI_MODE_STORAGE_KEY = "oli-local-mode";

export const OLI_ENDPOINT_STORAGE_KEY = "oli-local-endpoint";

export type OliMode = "local" | "demo" | "backend";

export interface OliSlashCommand {
  command: string;
  descriptionKey: I18nKey;
  /** Sent to the daemon as-is; the brain classifies slash commands first. */
  immediate?: boolean;
}

/**
 * Built-in commands. AngelScript skills add their own triggers at runtime, so
 * the composer merges these with the skill list from the daemon.
 */
export const OLI_SLASH_COMMANDS: readonly OliSlashCommand[] = [
  { command: "/help", descriptionKey: I18nKey.OLI$CMD_HELP, immediate: true },
  {
    command: "/status",
    descriptionKey: I18nKey.OLI$CMD_STATUS,
    immediate: true,
  },
  { command: "/diff", descriptionKey: I18nKey.OLI$CMD_DIFF, immediate: true },
  { command: "/index", descriptionKey: I18nKey.OLI$CMD_INDEX, immediate: true },
  {
    command: "/skills",
    descriptionKey: I18nKey.OLI$CMD_SKILLS,
    immediate: true,
  },
  {
    command: "/memory",
    descriptionKey: I18nKey.OLI$CMD_MEMORY,
    immediate: true,
  },
  { command: "/clear", descriptionKey: I18nKey.OLI$CMD_CLEAR, immediate: true },
];

/** Composer history depth. */
export const OLI_HISTORY_LIMIT = 50;
