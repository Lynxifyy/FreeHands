import { TerminalBoxesLoader } from "#/components/shared/terminal-boxes-loader";

// Boot-screen chrome. These strings render before the i18n bundles are
// guaranteed to be loaded, so they are deliberately not translated.
const SPLASH_PROMPT = ">_ freehands";
const SPLASH_OK_TAG = "[ok]";
const SPLASH_PENDING_TAG = "[..]";
const SPLASH_DONE_LINES = ["initializing ui shell", "loading skills"];
const SPLASH_ACTIVE_LINE = "Openhands agent starting";

/**
 * Full-screen terminal-style splash screen shown during app bootstrap instead
 * of a bare icon and spinner.
 */
export function TerminalSplashScreen() {
  return (
    <main
      data-testid="terminal-splash-screen"
      className="flex min-h-screen w-full items-center justify-center bg-[#07090b] px-6 font-mono text-white"
    >
      <div className="flex w-full max-w-xs flex-col items-center gap-5 rounded-xl border border-white/15 bg-[#0d1114] px-7 py-8 shadow-2xl">
        <div className="flex w-full items-center justify-between border-b border-white/10 pb-2 text-[11px] text-white/60">
          <span>{SPLASH_PROMPT}</span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-white/25" />
            <span className="h-2 w-2 rounded-full bg-white/40" />
            <span className="h-2 w-2 rounded-full bg-white/75" />
          </span>
        </div>

        <TerminalBoxesLoader size={76} testId="splash-terminal-boxes" />

        <div className="w-full space-y-1 text-left text-[11px] leading-relaxed">
          {SPLASH_DONE_LINES.map((line) => (
            <p key={line} className="text-white/80">
              <span className="text-white/45">{SPLASH_OK_TAG}</span> {line}
            </p>
          ))}
          <p className="text-white">
            <span className="text-white/55">{SPLASH_PENDING_TAG}</span>{" "}
            {SPLASH_ACTIVE_LINE}
            <span className="ml-0.5 inline-block h-3 w-1.5 animate-pulse bg-white align-middle" />
          </p>
        </div>
      </div>
    </main>
  );
}
