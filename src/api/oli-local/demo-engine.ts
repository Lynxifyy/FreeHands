import type { OliServerEvent } from "./protocol";
import { I18nKey } from "#/i18n/declaration";
import { summarizeUnifiedDiff } from "#/utils/oli-phases";

export interface OliDemoStep {
  delayMs: number;
  event: OliServerEvent;
}

type Translate = (
  key: I18nKey,
  vars?: Record<string, string | number>,
) => string;

const DEMO_DIFF = [
  "--- a/src/components/features/sidebar/sidebar-rail-body.tsx",
  "+++ b/src/components/features/sidebar/sidebar-rail-body.tsx",
  "@@ -228,9 +228,12 @@",
  '-          to="/settings/agents"',
  '+          to="/oli"',
  "           label={t(I18nKey.SIDEBAR$OLI)}",
  '           testId="sidebar-oli-link"',
  '-          forceActive={currentPath.startsWith("/settings/agents")}',
  "-          icon={<Sparkles width={ICON_SIZE} height={ICON_SIZE} />}",
  '+          forceActive={currentPath.startsWith("/oli")}',
  '+          icon={<OliRobotHead size={ICON_SIZE} status="thinking" />}',
].join("\n");

const trace = (
  tool: string,
  summary: string,
  outputPreview: string,
  durationMs: number,
  status: "ok" | "denied" = "ok",
): OliServerEvent => ({
  kind: "trace",
  trace: {
    traceId: `tr_${tool}_${summary.length}`,
    tool,
    status,
    durationMs,
    summary,
    outputPreview,
  },
});

const phase = (
  name: Extract<OliServerEvent, { kind: "phase" }>["phase"],
  label: string,
  progress?: number,
): OliServerEvent => ({ kind: "phase", phase: name, label, progress });

/**
 * The demo engine: a deterministic script that walks the same phase machine and
 * emits the same events as the real brain, so the page can be explored and
 * tested without a daemon. It is labelled as scripted in the UI — it does no
 * retrieval and runs no tools.
 */
export function buildDemoTimeline(text: string, t: Translate): OliDemoStep[] {
  const prompt = text.trim().toLowerCase();
  const steps: OliDemoStep[] = [
    { delayMs: 90, event: phase("parsing", t(I18nKey.OLI$PHASE_PARSING_HINT)) },
  ];

  const push = (delayMs: number, event: OliServerEvent) =>
    steps.push({ delayMs, event });
  const reply = (key: I18nKey, vars?: Record<string, string | number>) =>
    push(120, {
      kind: "message",
      role: "assistant",
      text: t(key, vars),
    });

  if (prompt.startsWith("/help")) {
    push(120, phase("responding", t(I18nKey.OLI$PHASE_RESPONDING_HINT)));
    reply(I18nKey.OLI$DEMO_REPLY_HELP);
    push(60, phase("idle", ""));
    return steps;
  }

  push(180, phase("retrieving", t(I18nKey.OLI$PHASE_RETRIEVING_HINT), 0.4));

  if (/(^|\s)(diff)(\s|$)/.test(prompt)) {
    push(
      140,
      trace("git_diff", "working tree", "3 files changed, 12 insertions", 22),
    );
  } else if (/(test|spec)/.test(prompt)) {
    push(
      220,
      trace(
        "run_tests",
        "cargo test",
        "test result: ok. 42 passed; 0 failed",
        1840,
      ),
    );
  } else if (/(status|branch)/.test(prompt)) {
    push(110, trace("git_status", "clean working tree", "## main", 12));
  } else if (/(fix|edit|patch|rename|refactor)/.test(prompt)) {
    push(
      130,
      trace(
        "read_file",
        "sidebar-rail-body.tsx",
        " 228→ 240  <SidebarNavLink",
        9,
      ),
    );
    push(
      180,
      trace(
        "patch_file",
        "1 file, dry run",
        "src/components/features/sidebar/sidebar-rail-body.tsx",
        31,
      ),
    );
    push(
      80,
      phase("awaiting_confirmation", t(I18nKey.OLI$PHASE_AWAITING_HINT)),
    );
    push(80, {
      kind: "diff",
      diff: {
        patchId: "patch_demo_1",
        path: "src/components/features/sidebar/sidebar-rail-body.tsx",
        diff: DEMO_DIFF,
        ...summarizeUnifiedDiff(DEMO_DIFF),
      },
    });
    reply(I18nKey.OLI$DEMO_REPLY_EDIT);
    push(60, phase("idle", ""));
    return steps;
  } else {
    push(
      160,
      trace(
        "search_text",
        "2 matches in 1 file",
        "src/components/features/sidebar/sidebar-rail-body.tsx:231",
        18,
      ),
    );
  }

  push(150, phase("responding", t(I18nKey.OLI$PHASE_RESPONDING_HINT), 0.8));
  reply(I18nKey.OLI$DEMO_REPLY_FALLBACK);
  push(60, phase("idle", ""));
  return steps;
}
