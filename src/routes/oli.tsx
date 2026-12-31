import React from "react";
import { useTranslation } from "react-i18next";
import { ArrowUpRight, TriangleAlert } from "lucide-react";
import { NavigationLink } from "#/components/shared/navigation-link";
import { OliComposer } from "#/components/features/oli/oli-composer";
import { OliContextDrawer } from "#/components/features/oli/oli-context-drawer";
import { OliPageHeader } from "#/components/features/oli/oli-page-header";
import { OliStatusStrip } from "#/components/features/oli/oli-status-strip";
import { OliTranscript } from "#/components/features/oli/oli-transcript";
import { DEFAULT_WORKING_DIR } from "#/api/agent-server-config";
import { useOliSession } from "#/hooks/use-oli-session";
import { I18nKey } from "#/i18n/declaration";

const AGENT_PROFILES_PATH = "/settings/agents";

const MODE_HINT_KEY = {
  demo: I18nKey.OLI$MODE_DEMO_HINT,
  local: I18nKey.OLI$MODE_LOCAL_HINT,
  backend: I18nKey.OLI$MODE_BACKEND_HINT,
} as const;

function BackendPanel() {
  const { t } = useTranslation("openhands");
  return (
    <div className="mx-auto mt-8 w-full max-w-3xl rounded-xl border border-border bg-surface/60 p-4">
      <p className="text-sm font-medium text-content">
        {t(I18nKey.OLI$MODE_BACKEND_HINT)}
      </p>
      <NavigationLink
        to={AGENT_PROFILES_PATH}
        className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-border-subtle px-3 py-1.5 text-xs text-text-secondary transition-colors hover:bg-interactive-hover hover:text-content"
      >
        {t(I18nKey.OLI$MODE_BACKEND_ACTION)}
        <ArrowUpRight width={12} height={12} />
      </NavigationLink>
    </div>
  );
}

/**
 * Oli's own page: a terminal-native agent view over the same JSON-RPC events the
 * `oli-core` CLI renders. No PTY is embedded — every line here is a structured
 * phase, trace, message or patch from the engine.
 */
function OliScreen() {
  const { t } = useTranslation("openhands");
  const session = useOliSession();
  const [drawerOpen, setDrawerOpen] = React.useState(false);

  return (
    <div className="flex h-full min-h-0 flex-col bg-canvas-base">
      <OliPageHeader
        mode={session.state.mode}
        connection={session.state.connection}
        skillCount={session.state.skills.length}
        workspacePath={DEFAULT_WORKING_DIR}
        drawerOpen={drawerOpen}
        onModeChange={session.setMode}
        onToggleDrawer={() => setDrawerOpen((open) => !open)}
      />

      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto">
            {session.state.mode === "backend" ? (
              <BackendPanel />
            ) : (
              <>
                <p className="mx-auto w-full max-w-3xl px-4 pt-3 font-mono text-[11px] text-text-tertiary">
                  {t(MODE_HINT_KEY[session.state.mode])}
                </p>
                {session.state.error ? (
                  <div
                    role="alert"
                    className="mx-auto mt-2 flex w-full max-w-3xl items-start gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-[11.5px] text-danger"
                  >
                    <TriangleAlert width={13} height={13} className="mt-0.5" />
                    <span>
                      <span className="font-medium">
                        {t(I18nKey.OLI$ERROR_TITLE)}
                      </span>
                      {": "}
                      {session.state.error}
                    </span>
                  </div>
                ) : null}
                <OliTranscript
                  items={session.state.timeline}
                  onApply={session.confirmPatch}
                  onDiscard={session.discardPatch}
                />
              </>
            )}
          </div>

          {session.state.mode !== "backend" ? (
            <>
              <OliStatusStrip
                phase={session.state.phase}
                label={session.state.phaseLabel}
                progress={session.state.progress}
                startedAt={session.state.startedAt}
              />
              <OliComposer
                busy={session.busy}
                skills={session.state.skills}
                history={session.state.history}
                onSubmit={session.submit}
                onStop={session.cancel}
              />
            </>
          ) : null}
        </div>

        {drawerOpen ? (
          <OliContextDrawer
            skills={session.state.skills}
            mode={session.state.mode}
            endpoint={session.endpoint}
            onReloadSkills={session.reloadSkills}
          />
        ) : null}
      </div>
    </div>
  );
}

export default OliScreen;
