import { StackedBoxesMark } from "#/components/shared/stacked-boxes-mark";

// Boot-screen chrome. These strings render before the i18n bundles are
// guaranteed to be loaded, so they are deliberately not translated.
const SPLASH_PROMPT = ">_ freehands";
const SPLASH_WORDMARK = "FreeHands";
const SPLASH_TAGLINE = "agent canvas";
const SPLASH_COMMAND = "$ freehands --boot";
const SPLASH_OK_TAG = "[ok]";
const SPLASH_PENDING_TAG = "[..]";

const SPLASH_DONE_LINES = [
  "mounting workspace",
  "loading skills",
  "linking agent runtime",
];

const SPLASH_ACTIVE_LINE = "starting agent";
const SPLASH_FOOTER = "self-hosted control center";

/**
 * Full-screen terminal-style boot splash shown during app bootstrap instead of
 * a bare icon and spinner: the three boxes drop in one at a time, the boot log
 * types itself, and a scanline sweeps the panel. Every animation is decorative
 * and collapses to its end state under `prefers-reduced-motion`.
 */
export function TerminalSplashScreen() {
  return (
    <main
      data-testid="terminal-splash-screen"
      className="relative flex min-h-screen w-full items-center justify-center overflow-hidden bg-[#07090b] px-6 py-10 font-mono text-white"
    >
      <div aria-hidden="true" className="fh-splash-aurora" />
      <div aria-hidden="true" className="fh-splash-grid" />
      <div aria-hidden="true" className="fh-splash-scan" />

      <div className="relative z-10 flex w-full max-w-[21rem] flex-col items-center gap-5">
        <div className="relative flex items-center justify-center">
          <div aria-hidden="true" className="fh-splash-glow" />
          <div className="fh-splash-mark-bob">
            <StackedBoxesMark
              size={124}
              animated
              testId="splash-terminal-boxes"
            />
          </div>
        </div>

        <div className="flex flex-col items-center gap-1">
          <p className="text-[17px] font-semibold tracking-[0.36em] text-white/90 uppercase">
            {SPLASH_WORDMARK}
          </p>
          <p className="text-[9px] tracking-[0.42em] text-white/35 uppercase">
            {SPLASH_TAGLINE}
          </p>
        </div>

        <div className="w-full overflow-hidden rounded-xl border border-white/12 bg-[#0b0f13]/85 shadow-[0_28px_80px_-40px_rgba(0,0,0,0.95)] backdrop-blur-md">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-2 text-[11px] text-white/60">
            <span>{SPLASH_PROMPT}</span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-white/25" />
              <span className="h-2 w-2 rounded-full bg-white/40" />
              <span className="h-2 w-2 rounded-full bg-white/75" />
            </span>
          </div>

          <div className="space-y-1 px-4 py-3 text-left text-[11px] leading-relaxed">
            <p className="text-white/90">
              {SPLASH_COMMAND}
              <span className="fh-splash-caret ml-1 inline-block h-3 w-1.5 translate-y-0.5 bg-white/80 align-middle" />
            </p>

            {SPLASH_DONE_LINES.map((line, index) => (
              <p
                key={line}
                className="fh-splash-line text-white/75"
                style={{ animationDelay: `${140 + index * 180}ms` }}
              >
                <span className="text-white/40">{SPLASH_OK_TAG}</span> {line}
              </p>
            ))}

            <p
              className="fh-splash-line text-white"
              style={{
                animationDelay: `${140 + SPLASH_DONE_LINES.length * 180}ms`,
              }}
            >
              <span className="text-white/55">{SPLASH_PENDING_TAG}</span>{" "}
              {SPLASH_ACTIVE_LINE}
              <span className="ml-0.5 inline-block h-3 w-1.5 animate-pulse bg-white align-middle" />
            </p>

            <div className="relative mt-3 h-1 overflow-hidden rounded-full bg-white/10">
              <span className="fh-splash-bar absolute inset-y-0 left-0 w-1/3 rounded-full bg-gradient-to-r from-transparent via-white/70 to-transparent" />
            </div>
          </div>
        </div>

        <p className="text-[9px] tracking-[0.3em] text-white/25 uppercase">
          {SPLASH_FOOTER}
        </p>
      </div>
    </main>
  );
}
