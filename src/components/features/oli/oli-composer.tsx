import React from "react";
import { useTranslation } from "react-i18next";
import { CornerDownLeft, Square } from "lucide-react";
import { OLI_SLASH_COMMANDS } from "#/constants/oli-local";
import type { OliSkillSummary } from "#/api/oli-local/protocol";
import { I18nKey } from "#/i18n/declaration";
import { cn } from "#/utils/utils";

/** Terminal prompt prefix, matching what the CLI prints. */
const PROMPT_PREFIX = "oli";

const MAX_INPUT_ROWS = 6;
const INPUT_LINE_HEIGHT_PX = 20;

export interface OliCommandOption {
  value: string;
  description: string;
}

function buildOptions(
  skills: OliSkillSummary[],
  t: (key: I18nKey) => string,
): OliCommandOption[] {
  const builtIn = OLI_SLASH_COMMANDS.map((command) => ({
    value: command.command,
    description: t(command.descriptionKey),
  }));
  const skillTriggers = skills.flatMap((skill) =>
    skill.triggers
      .filter((trigger) => trigger.startsWith("/"))
      .map((trigger) => ({ value: trigger, description: skill.name })),
  );
  return [...builtIn, ...skillTriggers];
}

interface OliComposerProps {
  busy: boolean;
  skills: OliSkillSummary[];
  history: readonly string[];
  disabled?: boolean;
  onSubmit: (text: string) => void;
  onStop: () => void;
}

/**
 * The command line. Slash completion, history recall and the stop button all
 * live here so the transcript above stays a pure log.
 */
export function OliComposer({
  busy,
  skills,
  history,
  disabled = false,
  onSubmit,
  onStop,
}: OliComposerProps) {
  const { t } = useTranslation("openhands");
  const [value, setValue] = React.useState("");
  const [selected, setSelected] = React.useState(0);
  const [historyIndex, setHistoryIndex] = React.useState<number | null>(null);
  const inputRef = React.useRef<HTMLTextAreaElement | null>(null);

  const options = React.useMemo(
    () => buildOptions(skills, (key) => t(key)),
    [skills, t],
  );

  const slashQuery =
    value.startsWith("/") && !value.includes(" ")
      ? value.trim().toLowerCase()
      : null;
  const matches = React.useMemo(() => {
    if (slashQuery === null) return [];
    return options
      .filter((option) => option.value.toLowerCase().startsWith(slashQuery))
      .slice(0, 8);
  }, [options, slashQuery]);
  const popupOpen = matches.length > 0;
  const activeIndex = popupOpen ? Math.min(selected, matches.length - 1) : 0;

  React.useLayoutEffect(() => {
    const element = inputRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(
      element.scrollHeight,
      MAX_INPUT_ROWS * INPUT_LINE_HEIGHT_PX,
    )}px`;
  }, [value]);

  const reset = () => {
    setValue("");
    setHistoryIndex(null);
    setSelected(0);
  };

  const submit = () => {
    const trimmed = value.trim();
    if (!trimmed || disabled) return;
    onSubmit(trimmed);
    reset();
  };

  const completeWith = (option: OliCommandOption) => {
    setValue(`${option.value} `);
    setSelected(0);
    inputRef.current?.focus();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (popupOpen) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setSelected((index) => (index + 1) % matches.length);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setSelected((index) => (index - 1 + matches.length) % matches.length);
        return;
      }
      if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey)) {
        event.preventDefault();
        completeWith(matches[activeIndex]);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setValue("");
        return;
      }
    }

    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submit();
      return;
    }

    if (event.key === "ArrowUp" && history.length > 0) {
      event.preventDefault();
      const nextIndex =
        historyIndex === null
          ? history.length - 1
          : Math.max(0, historyIndex - 1);
      setHistoryIndex(nextIndex);
      setValue(history[nextIndex]);
      return;
    }

    if (event.key === "ArrowDown" && historyIndex !== null) {
      event.preventDefault();
      if (historyIndex >= history.length - 1) {
        setHistoryIndex(null);
        setValue("");
        return;
      }
      const nextIndex = historyIndex + 1;
      setHistoryIndex(nextIndex);
      setValue(history[nextIndex]);
    }
  };

  return (
    <div className="border-t border-border-subtle bg-surface-deep/80 px-4 py-2.5">
      <div className="mx-auto w-full max-w-3xl">
        {popupOpen ? (
          <ul
            role="listbox"
            aria-label={t(I18nKey.OLI$CMD_HELP)}
            className="mb-1.5 overflow-hidden rounded-lg border border-border bg-surface shadow-lg"
          >
            {matches.map((option, index) => (
              <li key={option.value}>
                <button
                  type="button"
                  role="option"
                  aria-selected={index === activeIndex}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => completeWith(option)}
                  className={cn(
                    "flex w-full items-baseline gap-3 px-2.5 py-1.5 text-left font-mono text-[11.5px]",
                    index === activeIndex
                      ? "bg-interactive-hover text-content"
                      : "text-text-secondary hover:bg-interactive-hover",
                  )}
                >
                  <span className="text-logo">{option.value}</span>
                  <span className="min-w-0 flex-1 truncate text-text-tertiary">
                    {option.description}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}

        <div className="flex items-end gap-2 rounded-xl border border-border bg-surface px-2.5 py-1.5 focus-within:border-logo/60">
          <span
            aria-hidden="true"
            className="select-none pb-1 font-mono text-[12.5px] text-logo"
          >
            {PROMPT_PREFIX}
            <span className="text-text-tertiary"> &gt;</span>
          </span>
          <textarea
            ref={inputRef}
            rows={1}
            value={value}
            disabled={disabled}
            aria-label={t(I18nKey.OLI$COMPOSER_PLACEHOLDER)}
            placeholder={t(I18nKey.OLI$COMPOSER_PLACEHOLDER)}
            onChange={(event) => {
              setValue(event.target.value);
              setHistoryIndex(null);
            }}
            onKeyDown={handleKeyDown}
            className="min-h-5 flex-1 resize-none bg-transparent py-1 font-mono text-[12.5px] leading-5 text-content caret-logo outline-none placeholder:text-text-tertiary disabled:opacity-60"
          />
          {busy ? (
            <button
              type="button"
              onClick={onStop}
              className="mb-0.5 flex items-center gap-1 rounded-lg border border-danger/40 px-2 py-1 font-mono text-[11px] text-danger transition-colors hover:bg-danger/10"
            >
              <Square width={10} height={10} />
              {t(I18nKey.OLI$STOP)}
            </button>
          ) : (
            <button
              type="button"
              onClick={submit}
              disabled={disabled || value.trim().length === 0}
              aria-label={t(I18nKey.OLI$COMPOSER_SEND)}
              className="mb-0.5 flex items-center gap-1 rounded-lg bg-primary px-2 py-1 font-mono text-[11px] text-on-primary transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              <CornerDownLeft width={11} height={11} />
              {t(I18nKey.OLI$COMPOSER_SEND)}
            </button>
          )}
        </div>
        <p className="mt-1 pl-1 font-mono text-[10.5px] text-text-tertiary">
          {t(I18nKey.OLI$COMPOSER_HINT)}
        </p>
      </div>
    </div>
  );
}
