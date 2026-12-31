import type { OliPhase } from "#/api/oli-local/protocol";
import type { OliStatus } from "#/utils/oli-activity";

/** Braille spinner, 80 ms per frame. */
export const OLI_SPINNER_FRAMES = [
  "⠋",
  "⠙",
  "⠹",
  "⠸",
  "⠼",
  "⠴",
  "⠦",
  "⠧",
  "⠇",
  "⠏",
] as const;

/** `--ascii` fallback, 120 ms per frame, for terminals without Braille glyphs. */
export const OLI_ASCII_SPINNER_FRAMES = ["|", "/", "-", "\\"] as const;

export const OLI_SPINNER_FRAME_MS = 80;
export const OLI_ASCII_SPINNER_FRAME_MS = 120;

/**
 * The phase as it appears on the wire, upper-cased for the terminal badge. This
 * is a protocol identifier rather than prose, which is why it is not localized.
 */
export function oliPhaseTag(phase: OliPhase): string {
  return phase.replace(/_/g, " ").toUpperCase();
}

/**
 * Which face Oli shows for a phase: it reads as writing code only while tools
 * are actually running, and as thinking the rest of the time.
 */
export function oliStatusForPhase(phase: OliPhase): OliStatus {
  return phase === "executing" ? "coding" : "thinking";
}

/** A phase is "running" when the user should see a spinner. */
export function isOliPhaseActive(phase: OliPhase): boolean {
  return (
    phase === "parsing" ||
    phase === "retrieving" ||
    phase === "planning" ||
    phase === "executing" ||
    phase === "responding"
  );
}

export function spinnerFrame(
  tick: number,
  { ascii = false }: { ascii?: boolean } = {},
): string {
  const frames = ascii ? OLI_ASCII_SPINNER_FRAMES : OLI_SPINNER_FRAMES;
  return frames[Math.abs(tick) % frames.length];
}

/** `820ms`, `1.42s`, `1m 04s` — the same formatting the CLI uses. */
export function formatOliElapsed(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(2)}s`;
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${String(seconds).padStart(2, "0")}s`;
}

/** Counts a unified diff's added/removed lines, ignoring file headers. */
export function summarizeUnifiedDiff(diff: string): {
  added: number;
  removed: number;
} {
  let added = 0;
  let removed = 0;
  for (const line of diff.split("\n")) {
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) added += 1;
    else if (line.startsWith("-")) removed += 1;
  }
  return { added, removed };
}
