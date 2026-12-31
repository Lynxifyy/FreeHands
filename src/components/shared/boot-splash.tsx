import React from "react";
import { TerminalSplashScreen } from "#/components/shared/terminal-splash-screen";
import { cn } from "#/utils/utils";

/** Shortest time the boot splash stays on screen, so it reads as intentional
 *  rather than a flicker on a warm cache. */
const MIN_VISIBLE_MS = 900;
/** Must match the `fh-splash-out` animation duration. */
const FADE_MS = 340;

type Phase = "visible" | "leaving" | "gone";

/**
 * Boot splash shown over the app shell until the document has loaded.
 *
 * Rendered on the server as part of the root layout, so the first paint is the
 * branded splash instead of a blank page, then fades out on its own. It is
 * decorative and never interactive: `pointer-events-none` means it cannot
 * swallow a click or a test action while it fades.
 */
export function BootSplash() {
  const [phase, setPhase] = React.useState<Phase>("visible");

  React.useEffect(() => {
    let fadeTimer: ReturnType<typeof setTimeout> | undefined;
    let cancelled = false;

    const documentLoaded = new Promise<void>((resolve) => {
      if (document.readyState === "complete") {
        resolve();
        return;
      }
      window.addEventListener("load", () => resolve(), { once: true });
    });

    const minimumVisible = new Promise<void>((resolve) => {
      setTimeout(resolve, MIN_VISIBLE_MS);
    });

    void Promise.all([documentLoaded, minimumVisible]).then(() => {
      if (cancelled) return;
      setPhase("leaving");
      fadeTimer = setTimeout(() => {
        if (!cancelled) setPhase("gone");
      }, FADE_MS);
    });

    return () => {
      cancelled = true;
      if (fadeTimer) clearTimeout(fadeTimer);
    };
  }, []);

  if (phase === "gone") return null;

  return (
    <div
      data-testid="boot-splash"
      aria-hidden="true"
      className={cn(
        "pointer-events-none fixed inset-0 z-[100]",
        phase === "leaving" && "fh-splash-leaving",
      )}
    >
      <TerminalSplashScreen />
    </div>
  );
}
