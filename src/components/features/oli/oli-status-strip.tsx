import React from "react";
import type { OliPhase } from "#/api/oli-local/protocol";
import { usePrefersReducedMotion } from "#/hooks/use-prefers-reduced-motion";
import {
  OLI_SPINNER_FRAME_MS,
  formatOliElapsed,
  isOliPhaseActive,
  oliPhaseTag,
  spinnerFrame,
} from "#/utils/oli-phases";
import { cn } from "#/utils/utils";

const ELAPSED_TICK_MS = 100;

interface OliStatusStripProps {
  phase: OliPhase;
  label: string;
  progress: number | null;
  startedAt: number | null;
  ascii?: boolean;
}

/**
 * The live phase line: spinner, phase tag, what is happening and how long it
 * has been happening. It only ticks while a phase is running, so an idle page
 * costs nothing.
 */
export function OliStatusStrip({
  phase,
  label,
  progress,
  startedAt,
  ascii = false,
}: OliStatusStripProps) {
  const reducedMotion = usePrefersReducedMotion();
  const active = isOliPhaseActive(phase);
  const [tick, setTick] = React.useState(0);
  const [elapsedMs, setElapsedMs] = React.useState(0);

  React.useEffect(() => {
    if (!active || reducedMotion) {
      setTick(0);
      return undefined;
    }
    const timer = window.setInterval(
      () => setTick((value) => value + 1),
      OLI_SPINNER_FRAME_MS,
    );
    return () => window.clearInterval(timer);
  }, [active, reducedMotion]);

  React.useEffect(() => {
    if (!active || startedAt === null) {
      setElapsedMs(0);
      return undefined;
    }
    setElapsedMs(Date.now() - startedAt);
    const timer = window.setInterval(
      () => setElapsedMs(Date.now() - startedAt),
      ELAPSED_TICK_MS,
    );
    return () => window.clearInterval(timer);
  }, [active, startedAt]);

  const frame = active ? spinnerFrame(tick, { ascii }) : "·";
  const tag = oliPhaseTag(phase);

  return (
    <div
      data-testid="oli-status-strip"
      data-phase={phase}
      aria-live="polite"
      className="border-t border-border-subtle bg-surface-deep/70 px-4 py-1.5"
    >
      <div className="mx-auto flex w-full max-w-3xl items-center gap-2 font-mono text-[11px]">
        <span
          aria-hidden="true"
          className={cn(
            "w-3 shrink-0 text-center",
            active ? "text-logo" : "text-text-tertiary",
          )}
        >
          {frame}
        </span>
        <span className="shrink-0 text-text-tertiary">[{tag}]</span>
        <span className="min-w-0 flex-1 truncate text-text-secondary">
          {label}
        </span>
        {active && startedAt !== null ? (
          <span className="shrink-0 text-text-tertiary">
            {formatOliElapsed(elapsedMs)}
          </span>
        ) : null}
      </div>
      {active && progress !== null ? (
        <div className="mx-auto mt-1 w-full max-w-3xl">
          <div className="h-0.5 w-full overflow-hidden rounded-full bg-surface-raised">
            <div
              className="h-full rounded-full bg-logo transition-all duration-300"
              data-testid="oli-phase-progress"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
