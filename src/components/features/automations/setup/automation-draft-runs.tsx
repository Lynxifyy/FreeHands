/**
 * The draft strip above the form: whether the last save succeeded, the test
 * button, and the run history page a test opens.
 */

import { useTranslation } from "react-i18next";
import { AvailableLanguages } from "#/i18n";
import { I18nKey } from "#/i18n/declaration";
import { BrandButton } from "#/components/features/settings/brand-button";
import { BackNavButton } from "#/components/shared/buttons/back-nav-button";
import { cn } from "#/utils/utils";
import type { AutomationDraftApiResponse } from "#/manifests/types";
import type { AutomationRun } from "#/types/automation";
import { formatRelativeTime } from "#/utils/format-relative-time";
import { ActivityLogItem } from "../detail/activity-log-item";
import { getDraftExecutionStatusText } from "./automation-setup-draft-service";

export function DraftStatusBar({
  draft,
  runs,
  isSubmitting,
  canTest,
  saveFailed,
  onTest,
  onViewRuns,
}: {
  draft: AutomationDraftApiResponse;
  runs: AutomationRun[];
  isSubmitting: boolean;
  canTest: boolean;
  /** The latest save failed, so `draft` no longer describes the form. */
  saveFailed: boolean;
  onTest: () => void;
  onViewRuns: () => void;
}) {
  const { t, i18n } = useTranslation("openhands");
  const validationMessage = draft.validationErrors?.[0]?.message ?? null;
  const statusText = getDraftExecutionStatusText(draft, runs, t);

  // @spec FF-001 — Theme-aware validation and load errors
  // A 5% tint keeps the error text at 4.5:1 on every theme's surface.
  const validityClassName = cn(
    "max-w-full min-w-0 whitespace-normal rounded-full px-2.5 py-0.5 text-left text-xs leading-4",
    validationMessage
      ? "w-fit bg-red-500/5 text-feedback-error"
      : "bg-[var(--oh-success)]/10 text-[var(--oh-success)]",
  );

  return (
    <section
      data-testid="automation-setup-draft-details"
      className="flex flex-col gap-2 rounded-xl border border-[var(--oh-border)] bg-[var(--oh-surface)] px-3 py-2"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="truncate text-sm text-content">
            {t(I18nKey.AUTOMATION_SETUP$DRAFT_STATUS_TITLE)}
          </h3>
          <span className="truncate text-xs text-muted">
            {formatRelativeTime(
              draft.updatedAt,
              i18n?.language ?? AvailableLanguages[0].value,
              t,
            )}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {validationMessage || saveFailed ? null : (
            <span
              data-testid="automation-setup-draft-validity"
              className={validityClassName}
            >
              {statusText}
            </span>
          )}
          <BrandButton
            type="button"
            variant="secondary"
            testId="automation-setup-view-test-runs"
            className="!h-7 !min-h-7 !px-2.5 !text-xs"
            onClick={onViewRuns}
          >
            {t(I18nKey.AUTOMATION_SETUP$VIEW_TEST_RUNS)}
          </BrandButton>
          <BrandButton
            type="button"
            variant="primary"
            testId="automation-setup-draft-test"
            className="!h-7 !min-h-7 shrink-0 !px-2.5 !text-xs"
            isDisabled={isSubmitting || !canTest}
            aria-busy={isSubmitting}
            onClick={onTest}
          >
            {t(I18nKey.AUTOMATION_SETUP$TEST)}
          </BrandButton>
        </div>
      </div>
      {validationMessage ? (
        <p
          data-testid="automation-setup-draft-validity"
          className={validityClassName}
        >
          {statusText}
        </p>
      ) : null}
    </section>
  );
}

export function DraftRunTestButton({
  isSubmitting,
  canTest,
  onTest,
}: {
  isSubmitting: boolean;
  canTest: boolean;
  onTest: () => void;
}) {
  const { t } = useTranslation("openhands");
  return (
    <BrandButton
      type="button"
      variant="primary"
      testId="automation-setup-test"
      isDisabled={isSubmitting || !canTest}
      aria-busy={isSubmitting}
      onClick={onTest}
    >
      {t(I18nKey.AUTOMATION_SETUP$TEST)}
    </BrandButton>
  );
}

export function DraftRunsPage({
  runs,
  errors,
  isSubmitting,
  canTest,
  onBack,
  onTest,
}: {
  runs: AutomationRun[];
  errors: string[];
  isSubmitting: boolean;
  canTest: boolean;
  onBack: () => void;
  onTest: () => void;
}) {
  const { t } = useTranslation("openhands");

  return (
    <section
      data-testid="automation-setup-draft-runs-page"
      className="flex flex-col gap-4"
    >
      <BackNavButton testId="automation-setup-draft-runs-back" onClick={onBack}>
        {t(I18nKey.BUTTON$BACK)}
      </BackNavButton>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-xl font-medium text-content">
          {t(I18nKey.AUTOMATION_SETUP$TEST_RUNS)}
        </h3>
        {runs.length > 0 ? (
          <DraftRunTestButton
            canTest={canTest}
            isSubmitting={isSubmitting}
            onTest={onTest}
          />
        ) : null}
      </div>
      {errors.map((message) => (
        <p
          key={message}
          role="alert"
          data-testid="automation-setup-draft-runs-error"
          className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-feedback-error"
        >
          {message}
        </p>
      ))}
      {runs.length > 0 ? (
        <div className="overflow-hidden rounded-xl border border-[var(--oh-border)]">
          {runs.map((run, index) => (
            <div
              key={run.id}
              data-testid="automation-setup-draft-run"
              className={cn(index > 0 && "border-t border-[var(--oh-border)]")}
            >
              <ActivityLogItem run={run} />
            </div>
          ))}
        </div>
      ) : (
        <div
          data-testid="automation-setup-draft-runs-empty"
          className="flex flex-col items-center gap-3 rounded-xl border border-[var(--oh-border)] bg-[var(--oh-surface)] px-5 py-10 text-center"
        >
          <p className="text-sm text-content">
            {t(I18nKey.AUTOMATIONS$DETAIL$NO_RUNS)}
          </p>
          <p className="text-sm text-muted">
            {t(I18nKey.AUTOMATION_SETUP$TEST_RUNS_EMPTY_DESCRIPTION)}
          </p>
          <DraftRunTestButton
            canTest={canTest}
            isSubmitting={isSubmitting}
            onTest={onTest}
          />
        </div>
      )}
    </section>
  );
}
