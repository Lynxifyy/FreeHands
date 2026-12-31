import React from "react";
import { useTranslation } from "react-i18next";
import type { OliDiff } from "#/api/oli-local/protocol";
import type { OliDiffStatus } from "#/hooks/use-oli-session";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";

function diffLineClass(line: string): string {
  if (line.startsWith("+++") || line.startsWith("---")) {
    return "text-text-tertiary";
  }
  if (line.startsWith("@@")) return "text-logo";
  if (line.startsWith("+")) return "bg-success/10 text-success";
  if (line.startsWith("-")) return "bg-danger/10 text-danger";
  return "text-text-secondary";
}

interface OliDiffCardProps {
  diff: OliDiff;
  status: OliDiffStatus;
  onApply: (patchId: string) => void;
  onDiscard: (patchId: string) => void;
}

/**
 * A proposed patch. Nothing is written until Apply, which is the same gate the
 * CLI puts in front of `patch_file`.
 */
export function OliDiffCard({
  diff,
  status,
  onApply,
  onDiscard,
}: OliDiffCardProps) {
  const { t } = useTranslation("openhands");
  const pending = status === "pending";

  return (
    <div
      data-testid="oli-diff-card"
      className="overflow-hidden rounded-xl border border-border bg-surface"
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-border-subtle bg-surface-raised/60 px-3 py-2">
        <span className="font-mono text-[11px] text-content">{diff.path}</span>
        <span className="font-mono text-[11px] text-success">
          +{diff.added}
        </span>
        <span className="font-mono text-[11px] text-danger">
          -{diff.removed}
        </span>
        <span className="ml-auto flex items-center gap-1.5">
          {pending ? (
            <>
              <button
                type="button"
                onClick={() => onDiscard(diff.patchId)}
                className="rounded-md border border-border-subtle px-2 py-1 text-[11px] text-text-secondary transition-colors hover:bg-interactive-hover hover:text-content"
              >
                {t(I18nKey.OLI$DIFF_DISCARD)}
              </button>
              <button
                type="button"
                onClick={() => onApply(diff.patchId)}
                className="rounded-md bg-primary px-2 py-1 text-[11px] font-medium text-on-primary transition-opacity hover:opacity-90"
              >
                {t(I18nKey.OLI$DIFF_APPLY)}
              </button>
            </>
          ) : (
            <span
              className={cn(
                "rounded-md px-2 py-1 text-[11px]",
                status === "applied"
                  ? "bg-success/10 text-success"
                  : "bg-surface text-text-tertiary",
              )}
            >
              {status === "applied"
                ? t(I18nKey.OLI$DIFF_APPLIED)
                : t(I18nKey.OLI$DIFF_DISCARDED)}
            </span>
          )}
        </span>
      </div>
      <pre className="max-h-72 overflow-auto px-3 py-2 font-mono text-[11px] leading-relaxed">
        {diff.diff.split("\n").map((line, index) => (
          <div
            key={`${index}-${line.slice(0, 12)}`}
            className={cn("whitespace-pre", diffLineClass(line))}
          >
            {line || " "}
          </div>
        ))}
      </pre>
    </div>
  );
}
