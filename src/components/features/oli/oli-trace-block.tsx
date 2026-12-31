import React from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronRight, Loader2, ShieldX, X } from "lucide-react";
import type { OliTrace } from "#/api/oli-local/protocol";
import { I18nKey } from "#/i18n/declaration";
import { formatOliElapsed } from "#/utils/oli-phases";
import { cn } from "#/utils/utils";

const STATUS_ICON = {
  running: Loader2,
  ok: Check,
  error: X,
  denied: ShieldX,
} as const;

const STATUS_CLASS: Record<OliTrace["status"], string> = {
  running: "text-logo animate-spin motion-reduce:animate-none",
  ok: "text-success",
  error: "text-danger",
  denied: "text-feedback-warning",
};

interface OliTraceBlockProps {
  trace: OliTrace;
}

/**
 * One tool call, collapsed to a single terminal line until the reader opens it.
 * The summary line is what makes a long run scannable: tool, duration, result.
 */
export function OliTraceBlock({ trace }: OliTraceBlockProps) {
  const { t } = useTranslation("openhands");
  const [expanded, setExpanded] = React.useState(false);
  const Icon = STATUS_ICON[trace.status];
  const hasOutput = Boolean(trace.outputPreview);

  return (
    <div
      data-testid="oli-trace-block"
      data-tool={trace.tool}
      data-status={trace.status}
      className="rounded-lg border border-border-subtle/70 bg-surface/60"
    >
      <button
        type="button"
        disabled={!hasOutput}
        aria-expanded={hasOutput ? expanded : undefined}
        onClick={() => setExpanded((open) => !open)}
        className={cn(
          "flex w-full items-center gap-2 px-2.5 py-1.5 text-left font-mono text-[11.5px]",
          hasOutput
            ? "cursor-pointer text-text-secondary hover:text-content"
            : "cursor-default text-text-tertiary",
        )}
      >
        <Icon width={12} height={12} className={STATUS_CLASS[trace.status]} />
        <span className="text-content">{trace.tool}</span>
        <span className="text-text-tertiary">
          {formatOliElapsed(trace.durationMs)}
        </span>
        <span className="min-w-0 flex-1 truncate text-text-secondary">
          {trace.summary}
        </span>
        {trace.status === "denied" ? (
          <span className="shrink-0 text-feedback-warning">
            {t(I18nKey.OLI$TRACE_DENIED)}
          </span>
        ) : null}
        {hasOutput ? (
          <ChevronRight
            width={12}
            height={12}
            className={cn(
              "shrink-0 transition-transform",
              expanded && "rotate-90",
            )}
          />
        ) : null}
      </button>
      {expanded && hasOutput ? (
        <pre className="overflow-x-auto border-t border-border-subtle/70 px-2.5 py-2 font-mono text-[11px] leading-relaxed text-text-tertiary">
          {trace.outputPreview}
        </pre>
      ) : null}
    </div>
  );
}
