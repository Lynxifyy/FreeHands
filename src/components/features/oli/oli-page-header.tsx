import React from "react";
import { useTranslation } from "react-i18next";
import { PanelRight } from "lucide-react";
import { OliRobotHead } from "#/components/features/chat/oli-robot-head";
import { I18nKey } from "#/i18n/declaration";
import type { OliMode } from "#/constants/oli-local";
import type { OliConnectionStatus } from "#/api/oli-local/transport";
import { cn } from "#/utils/utils";

const MODE_ORDER: readonly OliMode[] = ["demo", "local", "backend"];

/** Screen-reader name for the engine switch; the tags themselves stay technical. */
const ENGINE_LABEL = "Engine";

/** Protocol tags, not prose: they name the transport the page is using. */
const MODE_TAG: Record<OliMode, string> = {
  demo: "DEMO",
  local: "LOCAL",
  backend: "BACKEND",
};

const MODE_HINT_KEY: Record<OliMode, I18nKey> = {
  demo: I18nKey.OLI$MODE_DEMO_HINT,
  local: I18nKey.OLI$MODE_LOCAL_HINT,
  backend: I18nKey.OLI$MODE_BACKEND_HINT,
};

const CONNECTION_KEY: Record<OliConnectionStatus, I18nKey> = {
  connected: I18nKey.OLI$STATUS_CONNECTED,
  connecting: I18nKey.OLI$STATUS_CONNECTING,
  disconnected: I18nKey.OLI$STATUS_OFFLINE,
};

const CONNECTION_DOT_CLASS: Record<OliConnectionStatus, string> = {
  connected: "bg-success",
  connecting: "bg-feedback-warning",
  disconnected: "bg-text-tertiary",
};

interface OliPageHeaderProps {
  mode: OliMode;
  connection: OliConnectionStatus;
  skillCount: number;
  workspacePath: string;
  drawerOpen: boolean;
  onModeChange: (mode: OliMode) => void;
  onToggleDrawer: () => void;
}

export function OliPageHeader({
  mode,
  connection,
  skillCount,
  workspacePath,
  drawerOpen,
  onModeChange,
  onToggleDrawer,
}: OliPageHeaderProps) {
  const { t } = useTranslation("openhands");

  return (
    <header className="flex flex-wrap items-center gap-3 border-b border-border-subtle bg-surface-deep/60 px-4 py-3 backdrop-blur">
      <div className="flex min-w-0 items-center gap-2.5">
        <OliRobotHead
          size={22}
          status={mode === "backend" ? "thinking" : "coding"}
          animate={connection === "connected" || mode === "demo"}
          testId="oli-header-robot"
        />
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-content">
              {t(I18nKey.SIDEBAR$OLI)}
            </span>
            <span className="rounded-full border border-logo/40 px-2 py-0.5 text-[10px] font-medium tracking-wide text-logo">
              {t(I18nKey.OLI$NO_LLM_BADGE)}
            </span>
          </div>
          <p
            className="truncate font-mono text-[11px] text-text-tertiary"
            title={workspacePath}
          >
            {workspacePath}
          </p>
        </div>
      </div>

      <div className="ml-auto flex items-center gap-2">
        <span
          className="hidden items-center gap-1.5 font-mono text-[11px] text-text-tertiary sm:inline-flex"
          title={t(CONNECTION_KEY[connection])}
        >
          <span
            className={cn(
              "inline-block size-1.5 rounded-full",
              CONNECTION_DOT_CLASS[connection],
            )}
          />
          {t(CONNECTION_KEY[connection])}
        </span>
        <span className="hidden items-center gap-1 rounded-full border border-border-subtle px-2 py-0.5 font-mono text-[11px] text-text-secondary md:inline-flex">
          {t(I18nKey.OLI$SKILLS_COUNT, { count: skillCount })}
        </span>

        <div
          role="group"
          aria-label={ENGINE_LABEL}
          className="flex items-center rounded-lg border border-border-subtle bg-surface p-0.5"
        >
          {MODE_ORDER.map((candidate) => {
            const active = candidate === mode;
            return (
              <button
                key={candidate}
                type="button"
                aria-pressed={active}
                title={t(MODE_HINT_KEY[candidate])}
                onClick={() => onModeChange(candidate)}
                className={cn(
                  "rounded-md px-2 py-1 font-mono text-[10px] tracking-wide transition-colors",
                  active
                    ? "bg-surface-raised text-content shadow-sm"
                    : "text-text-tertiary hover:text-content",
                )}
              >
                {MODE_TAG[candidate]}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onToggleDrawer}
          aria-pressed={drawerOpen}
          aria-label={t(I18nKey.OLI$CONTEXT_TITLE)}
          title={t(I18nKey.OLI$CONTEXT_TITLE)}
          className={cn(
            "rounded-lg border border-border-subtle p-1.5 transition-colors",
            drawerOpen
              ? "bg-surface-raised text-content"
              : "text-text-tertiary hover:text-content",
          )}
        >
          <PanelRight width={15} height={15} />
        </button>
      </div>
    </header>
  );
}
