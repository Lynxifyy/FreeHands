import React from "react";
import { useTranslation } from "react-i18next";
import { useTerminal, useTerminalTranscript } from "#/hooks/use-terminal";
import { useTerminalCommands } from "#/hooks/use-terminal-commands";
import { usePtyTerminal } from "#/hooks/use-pty-terminal";
import "@xterm/xterm/css/xterm.css";
import { RUNTIME_INACTIVE_STATES } from "#/types/agent-state";
import { cn } from "#/utils/utils";
import { WaitingForRuntimeMessage } from "../chat/waiting-for-runtime-message";
import { useAgentState } from "#/hooks/use-agent-state";
import { EmptyTerminalMessage } from "./empty-terminal-message";
import { I18nKey } from "#/i18n/declaration";
import {
  formControlBorderClassName,
  formControlHeightClassName,
  formControlRadiusClassName,
  formControlSurfaceClassName,
  formControlTransitionClassName,
} from "#/utils/form-control-classes";

function Terminal() {
  const { t } = useTranslation("openhands");
  const { curAgentState } = useAgentState();
  const {
    commands: typedCommands,
    run,
    isRunning,
    canRun,
  } = useTerminalCommands();

  const [interactive, setInteractive] = React.useState(false);
  const [ptyTimeout, setPtyTimeout] = React.useState(0);
  const [ptyOutput, setPtyOutput] = React.useState<
    Array<{ content: string; type: "raw" }>
  >([]);
  const pty = usePtyTerminal({
    enabled: interactive,
    timeoutSeconds: ptyTimeout,
    onOutput: (chunk) =>
      setPtyOutput((previous) => [
        ...previous,
        { content: chunk, type: "raw" },
      ]),
  });
  const transcript = useTerminalTranscript([...typedCommands, ...ptyOutput]);
  const hasCommands = transcript.length > 0;

  const isRuntimeInactive = RUNTIME_INACTIVE_STATES.includes(curAgentState);
  const hideTerminalSurface = isRuntimeInactive || !hasCommands;

  const ref = useTerminal(transcript);
  const [draft, setDraft] = React.useState("");

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft.trim()) return;
    if (interactive) {
      pty.send(draft);
    } else {
      run(draft);
    }
    setDraft("");
  };

  const canSubmit = interactive ? pty.active : canRun;

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {isRuntimeInactive && <WaitingForRuntimeMessage className="pt-16" />}

      {!isRuntimeInactive && !hasCommands && <EmptyTerminalMessage />}

      <div
        className={cn(
          "flex-1 min-h-0 p-4",
          hideTerminalSurface &&
            "pointer-events-none absolute inset-0 h-0 w-0 overflow-hidden p-0 opacity-0",
        )}
      >
        <div ref={ref} className="h-full w-full" />
      </div>

      {!isRuntimeInactive && (
        <form
          onSubmit={submit}
          className="flex shrink-0 items-center gap-2 border-t border-border p-2"
        >
          <span aria-hidden className="pl-1 font-mono text-sm text-muted">
            $
          </span>
          <button
            type="button"
            onClick={() => setInteractive((current) => !current)}
            aria-pressed={interactive}
            title="PTY"
            className={cn(
              "shrink-0 px-2 text-xs",
              formControlHeightClassName,
              formControlRadiusClassName,
              formControlBorderClassName,
              formControlTransitionClassName,
              interactive
                ? "bg-surface text-content"
                : "bg-surface-raised text-muted",
            )}
          >
            PTY
          </button>
          <input
            type="text"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            disabled={!canSubmit}
            aria-label={t(I18nKey.TERMINAL$COMMAND_INPUT)}
            placeholder={t(I18nKey.TERMINAL$COMMAND_PLACEHOLDER)}
            className={cn(
              "min-w-0 flex-1 px-2 font-mono text-sm text-content",
              formControlHeightClassName,
              formControlRadiusClassName,
              formControlBorderClassName,
              formControlSurfaceClassName,
              formControlTransitionClassName,
              "disabled:opacity-50",
            )}
          />
          {interactive ? (
            <>
              <select
                value={ptyTimeout}
                onChange={(event) => setPtyTimeout(Number(event.target.value))}
                aria-label={t(I18nKey.TERMINAL$PTY_TIMEOUT)}
                className={cn(
                  "shrink-0 px-1 text-xs",
                  formControlHeightClassName,
                  formControlRadiusClassName,
                  formControlBorderClassName,
                  formControlSurfaceClassName,
                )}
              >
                <option value={0}>{t(I18nKey.TERMINAL$NO_TIMEOUT)}</option>
                {[30, 60, 120].map((seconds) => (
                  <option key={seconds} value={seconds}>
                    {t(I18nKey.TERMINAL$TIMEOUT_SECONDS, { seconds })}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={pty.interrupt}
                disabled={!pty.active}
                title={t(I18nKey.TERMINAL$INTERRUPT)}
                className={cn(
                  "shrink-0 px-2 text-xs",
                  formControlHeightClassName,
                  formControlRadiusClassName,
                  formControlBorderClassName,
                  formControlSurfaceClassName,
                  "disabled:opacity-50",
                )}
              >
                {t(I18nKey.TERMINAL$INTERRUPT)}
              </button>
            </>
          ) : null}
          <button
            type="submit"
            disabled={!canSubmit || !draft.trim()}
            className={cn(
              "shrink-0 px-3 text-sm",
              formControlHeightClassName,
              formControlRadiusClassName,
              formControlBorderClassName,
              formControlSurfaceClassName,
              formControlTransitionClassName,
              "disabled:opacity-50",
            )}
          >
            {interactive && pty.isStarting
              ? t(I18nKey.TERMINAL$RUNNING)
              : isRunning
                ? t(I18nKey.TERMINAL$RUNNING)
                : t(I18nKey.BUTTON$SEND)}
          </button>
        </form>
      )}
    </div>
  );
}

export default Terminal;
