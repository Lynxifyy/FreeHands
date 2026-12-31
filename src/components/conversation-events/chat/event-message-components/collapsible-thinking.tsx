import React from "react";
import { useTranslation } from "react-i18next";
import ArrowDown from "#/icons/angle-down-solid.svg?react";
import ArrowUp from "#/icons/angle-up-solid.svg?react";
import { I18nKey } from "#/i18n/declaration";
import { MarkdownRenderer } from "../../../features/markdown/markdown-renderer";
import { TerminalBoxesLoader } from "../../../shared/terminal-boxes-loader";

interface CollapsibleThinkingProps {
  /** The thinking / reasoning content to display when expanded. */
  content: string;
}

/** First non-empty line, trimmed for the collapsed preview. */
function firstLine(content: string): string {
  const line = content
    .split("\n")
    .map((value) => value.trim())
    .find((value) => value.length > 0);
  if (!line) return "";
  const stripped = line.replace(/^[#>*\-\s]+/, "");
  return stripped.length > 140 ? `${stripped.slice(0, 139)}…` : stripped;
}

/**
 * Renders agent thinking or extended reasoning content inside a collapsible
 * terminal-timeline section with a visible connector line leading to the next
 * thought or action so reasoning steps never stack silently.
 */
export function CollapsibleThinking({ content }: CollapsibleThinkingProps) {
  const { t } = useTranslation("openhands");
  const [expanded, setExpanded] = React.useState(false);

  if (!content.trim()) {
    return null;
  }

  const Chevron = expanded ? ArrowUp : ArrowDown;
  const preview = firstLine(content);

  return (
    <div
      className="relative my-1 w-full py-1 pl-5 text-sm"
      data-testid="collapsible-thinking"
    >
      {/* Vertical terminal timeline connector line to next thought/action */}
      <span
        aria-hidden="true"
        data-testid="thinking-connector-line"
        className="pointer-events-none absolute left-[7px] top-4 -bottom-2 w-px bg-white/25"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-[4px] top-[11px] h-[7px] w-[7px] rounded-full border border-white/60 bg-[#0a0a0a]"
      />

      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        aria-label={
          expanded ? t(I18nKey.THINKING$COLLAPSE) : t(I18nKey.THINKING$EXPAND)
        }
        data-testid="collapsible-thinking-toggle"
        className="w-full flex items-center gap-2 text-left cursor-pointer"
      >
        <Chevron className="h-3.5 w-3.5 fill-muted flex-shrink-0" />
        <TerminalBoxesLoader size={16} className="flex-shrink-0" />
        <span className="font-mono text-xs font-medium text-muted">
          {`> ${t(I18nKey.THINKING$TITLE)}`}
        </span>
        {!expanded && preview ? (
          <span
            className="min-w-0 flex-1 truncate font-mono text-xs text-muted/80"
            data-testid="collapsible-thinking-preview"
          >
            {preview}
          </span>
        ) : null}
      </button>

      {expanded && (
        <div
          className="mt-1.5 border-l border-white/15 pl-4 font-mono text-xs"
          data-testid="collapsible-thinking-content"
        >
          <MarkdownRenderer>{content}</MarkdownRenderer>
        </div>
      )}
    </div>
  );
}
