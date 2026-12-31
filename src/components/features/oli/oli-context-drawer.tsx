import React from "react";
import { useTranslation } from "react-i18next";
import { RefreshCw } from "lucide-react";
import type { OliSkillSummary } from "#/api/oli-local/protocol";
import type { OliMode } from "#/constants/oli-local";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";

const ENDPOINT_LABEL = "Endpoint";

interface OliContextDrawerProps {
  skills: OliSkillSummary[];
  mode: OliMode;
  endpoint: string;
  onReloadSkills: () => void;
}

/**
 * What the engine has loaded right now. Skills come from the daemon, so in demo
 * mode the panel says so instead of inventing a list.
 */
export function OliContextDrawer({
  skills,
  mode,
  endpoint,
  onReloadSkills,
}: OliContextDrawerProps) {
  const { t } = useTranslation("openhands");

  return (
    <aside
      data-testid="oli-context-drawer"
      className="flex h-full w-72 shrink-0 flex-col gap-4 overflow-y-auto border-l border-border-subtle bg-surface-deep/60 p-3"
    >
      <section>
        <div className="mb-1.5 flex items-center justify-between">
          <h2 className="font-mono text-[10.5px] tracking-wide text-text-tertiary">
            {t(I18nKey.OLI$SKILLS_TITLE).toUpperCase()}
          </h2>
          <button
            type="button"
            onClick={onReloadSkills}
            aria-label={t(I18nKey.OLI$SKILLS_RELOAD)}
            title={t(I18nKey.OLI$SKILLS_RELOAD)}
            className="rounded-md p-1 text-text-tertiary transition-colors hover:bg-interactive-hover hover:text-content"
          >
            <RefreshCw width={12} height={12} />
          </button>
        </div>
        {skills.length === 0 ? (
          <p className="rounded-lg border border-border-subtle/70 bg-surface/50 px-2.5 py-2 font-mono text-[11px] text-text-tertiary">
            {mode === "local"
              ? t(I18nKey.OLI$SKILLS_EMPTY)
              : t(I18nKey.OLI$SKILLS_DEMO_ONLY)}
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {skills.map((skill) => (
              <li
                key={skill.id}
                className={cn(
                  "rounded-lg border px-2.5 py-1.5",
                  skill.enabled
                    ? "border-border-subtle/70 bg-surface/60"
                    : "border-border-subtle/40 bg-surface/30 opacity-60",
                )}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate font-mono text-[11.5px] text-content">
                    {skill.name}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-text-tertiary">
                    {skill.version}
                  </span>
                </div>
                {skill.triggers.length > 0 ? (
                  <p className="mt-0.5 truncate font-mono text-[10px] text-text-tertiary">
                    {skill.triggers.join(" · ")}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="mb-1.5 font-mono text-[10.5px] tracking-wide text-text-tertiary">
          {t(I18nKey.OLI$CONTEXT_TITLE).toUpperCase()}
        </h2>
        <p className="rounded-lg border border-border-subtle/70 bg-surface/50 px-2.5 py-2 font-mono text-[11px] text-text-tertiary">
          {t(I18nKey.OLI$CONTEXT_EMPTY)}
        </p>
      </section>

      {mode === "local" ? (
        <section>
          <h2 className="mb-1.5 font-mono text-[10.5px] tracking-wide text-text-tertiary">
            {ENDPOINT_LABEL}
          </h2>
          <p className="break-all rounded-lg border border-border-subtle/70 bg-surface/50 px-2.5 py-2 font-mono text-[11px] text-text-tertiary">
            {endpoint}
          </p>
          <p className="mt-1 font-mono text-[10px] text-text-tertiary">
            {t(I18nKey.OLI$CONNECT_HINT)}
          </p>
        </section>
      ) : null}
    </aside>
  );
}
